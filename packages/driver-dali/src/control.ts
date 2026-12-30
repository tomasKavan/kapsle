import { driverKit } from '@kapsle/driver-kit';
import type { CallOutcome, Clock, Logger } from '@kapsle/module-sdk';

import type { DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import type { DaliLevelSet } from './dali-level-set.js';
import type { DaliPriority } from './dali-priority.js';
import type { DaliAddress, DaliBusTransaction, DaliFrame } from './frame-model.js';
import { DaliFrames } from './frames.js';
import type { EntryFrames, EntrySettled } from './queue.js';
import { Ramp, type RampDirection } from './ramp.js';
import { STORE_SETTING, type GearSetting } from './tapped-change.js';

export type Outcomes = readonly CallOutcome<DaliBusTransaction, DaliBusExceptionKind>[];

/** Sends one entry through the queue of the bus (18 §3.1). */
export type SendEntry = (
  frames: EntryFrames,
  priority: DaliPriority,
  settled?: EntrySettled,
) => Promise<Outcomes>;

export type FadeSetting = 'fadeTime' | 'fadeRate';

/** The values of a record that start-up pushes to the bus (18 §10.1). */
export type FadeValues = { [K in FadeSetting]?: number | undefined };

export interface ControlDeps {
  readonly clock: Clock;
  readonly log: Logger;
  readonly send: SendEntry;
}

/** The limits of a level; `undefined` while unknown. */
export interface Limits {
  readonly minLevel: number | undefined;
  readonly maxLevel: number | undefined;
}

export interface SettingHandlers {
  readonly onGet: () => number;
  readonly onSet: (value: number) => Promise<number>;
}

interface MoveHandlers {
  readonly onCall: () => Promise<{ readonly ok: true; readonly result: undefined }>;
}

/** The handlers of the fields `dali.gear` and `dali.group` have alike. */
export interface ControlHandlers {
  readonly '@': {
    readonly onGet: () => { readonly intensity: number };
    readonly onSet: (value: DaliLevelSet) => Promise<DaliLevelSet>;
  };
  readonly fadeTime: SettingHandlers;
  readonly fadeRate: SettingHandlers;
  readonly powerOnLevel: SettingHandlers;
  readonly systemFailureLevel: SettingHandlers;
  readonly dimming: { readonly onGet: () => string };
  readonly up: MoveHandlers;
  readonly down: MoveHandlers;
  readonly stop: MoveHandlers;
}

/** The highest level, and fade time or rate (18 §9.1). */
const MAX_LEVEL = 254;
const MAX_FADE = 15;

export function known<T>(value: T | undefined): T {
  if (value === undefined) throw new driverKit.SourceUnreachable('not confirmed yet');
  return value;
}

// The limits of a `SET` payload are advisory (06 §5.1), so the driver refuses the value itself.
export function checkAtMost(value: number, max: number): void {
  if (value > max) throw new driverKit.RejectedPayload(`${String(value)} is above ${String(max)}`);
}

export const allOk = (outcomes: Outcomes): boolean => outcomes.every((outcome) => outcome.ok);

/** Throws what a `SET` with a failed frame answers (09 §3.6). */
export function checkSent(outcomes: Outcomes): void {
  for (const outcome of outcomes) {
    if (outcome.ok) continue;
    if (outcome.kind === 'domain-error') {
      throw new driverKit.DomainRefusal(outcome.domainErrorKind);
    }
    if (outcome.kind === 'timeout') throw new driverKit.SourceTimeout(outcome.detail);
    throw new driverKit.SourceUnreachable(outcome.detail);
  }
}

const isFade = (setting: GearSetting): setting is FadeSetting =>
  setting === 'fadeTime' || setting === 'fadeRate';

const done: MoveHandlers['onCall'] = () => Promise.resolve({ ok: true, result: undefined });

/**
 * What a gear and a group of one bus do alike: the level, the settings and `up`/`down`
 * (18 §9.1, §9.4). A `SET` also reaches the followers: the current members of a group.
 */
export abstract class Control {
  protected readonly address: DaliAddress;
  protected readonly deps: ControlDeps;
  /** What is confirmed; a member never confirmed is absent (18 §10). */
  protected cache: { -readonly [K in GearSetting]?: number } & { intensity?: number } = {};
  protected readonly ramp: Ramp;
  protected halted = false;
  /** The values of the record, current before the next queue entry takes its turn. */
  readonly #stored: FadeValues;
  /** What a client `SET` asks for and the bus has not yet answered. */
  readonly #pending: FadeValues = {};

  constructor(address: DaliAddress, stored: FadeValues, deps: ControlDeps) {
    this.address = address;
    this.#stored = { fadeTime: stored.fadeTime, fadeRate: stored.fadeRate };
    this.deps = deps;
    this.ramp = new Ramp(deps.clock, deps.log, {
      step: (direction) => this.step(direction),
      atLimit: (direction) => this.#atLimit(direction),
      readLevel: (signal) => this.reconcileLevel(signal),
      dimming: (state) => {
        this.emitDimming(state);
      },
    });
  }

  /** Ends the ramp and the start-up; nothing more is sent for them. */
  halt(): void {
    this.halted = true;
    this.ramp.dispose();
  }

  levelSeen(intensity: number): void {
    if (this.cache.intensity === intensity) return;
    this.cache.intensity = intensity;
    this.emitLevel(intensity);
  }

  settingSeen(setting: GearSetting, value: number): void {
    if (isFade(setting) && value > MAX_FADE) return;
    if (this.cache[setting] === value) return;
    this.cache[setting] = value;
    this.emitSetting(setting, value);
  }

  protected abstract emitLevel(intensity: number): void;
  protected abstract emitSetting(setting: GearSetting, value: number): void;
  protected abstract emitDimming(state: RampDirection | 'none'): void;
  /** The level after `up`/`down` (18 §9.3, §9.4). */
  protected abstract reconcileLevel(signal: AbortSignal): Promise<void>;
  protected abstract limits(): Limits;
  /** Writes what a `SET` of `fadeTime` or `fadeRate` changed (18 §11.1). */
  protected abstract record(values: FadeValues, followers: readonly Control[]): Promise<void>;

  /** Who a `SET` also reaches. */
  protected followers(): readonly Control[] {
    return [];
  }

  /** What a `SET` of `fadeTime` or `fadeRate` needs before it knows its followers. */
  protected prepareFade(): Promise<void> {
    return Promise.resolve();
  }

  /** One `UP` or `DOWN` of a loop. */
  protected async step(direction: RampDirection): Promise<void> {
    await this.deps.send([DaliFrames[direction](this.address)], 'set');
  }

  protected controlHandlers(): ControlHandlers {
    const move = (direction: RampDirection): MoveHandlers => ({
      onCall: () => {
        this.ramp.start(direction);
        return done();
      },
    });
    return {
      '@': {
        onGet: () => ({ intensity: known(this.cache.intensity) }),
        onSet: (value: DaliLevelSet) => this.#setLevel(value),
      },
      fadeTime: this.setting('fadeTime'),
      fadeRate: this.setting('fadeRate'),
      powerOnLevel: this.setting('powerOnLevel'),
      systemFailureLevel: this.setting('systemFailureLevel'),
      dimming: { onGet: () => this.ramp.direction },
      up: move('up'),
      down: move('down'),
      stop: {
        onCall: () => {
          this.ramp.end();
          return done();
        },
      },
    };
  }

  protected setting(setting: GearSetting): SettingHandlers {
    return {
      onGet: () => known(this.cache[setting]),
      onSet: async (value: number) => {
        if (isFade(setting)) {
          await this.#setFade(setting, value);
        } else {
          const targets = [this, ...this.followers()];
          checkSent(await this.deps.send(this.#settingFrames(setting, value), 'set'));
          for (const target of targets) target.settingSeen(setting, value);
        }
        return value;
      },
    };
  }

  /** Pushes a stored value to the bus at start-up (18 §10.1). */
  protected async restoreFade(setting: FadeSetting): Promise<void> {
    if (this.halted || this.#stored[setting] === undefined) return;
    let value: number | undefined;
    await this.deps.send(
      // Taken at the entry's turn: a client `SET` that went before must not be undone.
      () => {
        value = this.#pending[setting] ?? this.#stored[setting];
        return value === undefined ? [] : this.#settingFrames(setting, value);
      },
      'poll',
      (outcomes) => {
        if (value === undefined || !allOk(outcomes)) return;
        for (const target of [this, ...this.followers()]) target.settingSeen(setting, value);
      },
    );
  }

  #atLimit(direction: RampDirection): boolean {
    const { intensity } = this.cache;
    if (intensity === undefined) return false;
    const { minLevel, maxLevel } = this.limits();
    return direction === 'up'
      ? maxLevel !== undefined && intensity >= maxLevel
      : minLevel !== undefined && intensity <= minLevel;
  }

  /** 18 §9.2. */
  #levelFrames({ intensity, instant }: DaliLevelSet): readonly DaliFrame[] {
    const t = this.address;
    if (intensity === 0) return [DaliFrames.off(t, { fade: !instant })];
    const dapc = DaliFrames.dapc(t, intensity);
    return instant ? [DaliFrames.enableDapcSequence(t), dapc] : [dapc];
  }

  async #setLevel(value: DaliLevelSet): Promise<DaliLevelSet> {
    checkAtMost(value.intensity, MAX_LEVEL);
    const targets = [this, ...this.followers()];
    // A `SET` ends a running loop (21-01 §3.1).
    for (const target of targets) target.ramp.end();
    const sent = this.deps.send(this.#levelFrames(value), 'set').then(checkSent);
    const succeeded = sent.then(
      () => true,
      () => false,
    );
    for (const target of targets) target.ramp.levelSet(succeeded);
    await sent;
    for (const target of targets) target.levelSeen(value.intensity);
    return value;
  }

  #settingFrames(setting: GearSetting, value: number): readonly DaliFrame[] {
    return [DaliFrames.setDtr(value), STORE_SETTING[setting](this.address)];
  }

  async #setFade(setting: FadeSetting, value: number): Promise<void> {
    checkAtMost(value, MAX_FADE);
    const asked = new Set<Control>([this]);
    this.#pending[setting] = value;
    const forget = (): void => {
      for (const target of asked) {
        if (target.#pending[setting] === value) target.#pending[setting] = undefined;
      }
    };
    let followers: readonly Control[];
    try {
      await this.prepareFade();
      followers = this.followers();
      for (const follower of followers) {
        asked.add(follower);
        follower.#pending[setting] = value;
      }
      checkSent(
        await this.deps.send(this.#settingFrames(setting, value), 'set', (outcomes) => {
          if (allOk(outcomes)) for (const target of asked) target.#stored[setting] = value;
          forget();
        }),
      );
    } finally {
      // Nothing is left to do, unless something threw before the entry was settled.
      forget();
    }
    for (const target of asked) target.settingSeen(setting, value);
    await this.record({ [setting]: value }, followers);
  }
}
