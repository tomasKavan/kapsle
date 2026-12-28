import { isDeepStrictEqual } from 'node:util';

import { driverKit, type DriverKit } from '@kapsle/driver-kit';
import type { BoundDevice, CallOutcome, Clock, GroupId, Logger, Tail } from '@kapsle/module-sdk';

import type { DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import { DaliGear } from './dali-gear.js';
import type { DaliLevelSet } from './dali-level-set.js';
import type { DaliPriority } from './dali-priority.js';
import type { DaliAddress, DaliBusTransaction, DaliFrame } from './frame-model.js';
import { DaliFrames } from './frames.js';
import {
  groupChanges,
  groupFrame,
  groupSet,
  withChanges,
  type GroupChange,
} from './group-change.js';
import {
  queryActualLevel,
  queryGroups0to7,
  queryGroups8to15,
  queryStatus,
  type DaliQuery,
  type DaliStatusBits,
} from './queries.js';
import type { EntryFrames, EntrySettled } from './queue.js';
import { Ramp, type RampDirection } from './ramp.js';
import { STORE_SETTING, type GearSetting } from './tapped-change.js';

type Outcomes = readonly CallOutcome<DaliBusTransaction, DaliBusExceptionKind>[];

/** Sends one entry through the queue of the gear's bus (18 §3.1). */
export type SendEntry = (
  frames: EntryFrames,
  priority: DaliPriority,
  settled?: EntrySettled,
) => Promise<Outcomes>;

/** The values of a record that start-up pushes to the gear (18 §10.1). */
export interface StoredValues {
  fadeTime?: number | undefined;
  fadeRate?: number | undefined;
  groups?: readonly number[] | undefined;
}

export interface GearDeps {
  readonly clock: Clock;
  readonly log: Logger;
  readonly send: SendEntry;
  /** Writes values into the record of this gear (18 §11.1). */
  readonly store: (values: StoredValues) => Promise<void>;
}

/** The highest level, fade time or rate, and group number (18 §9.1). */
const MAX_LEVEL = 254;
const MAX_FADE = 15;
const MAX_GROUP = 15;

/** What is confirmed of a gear; a member never confirmed is absent (18 §10). */
type Cache = { -readonly [K in GearSetting]?: number } & {
  intensity?: number;
  groups?: readonly number[];
  status?: DaliStatusBits;
};

type FadeSetting = 'fadeTime' | 'fadeRate';

function known<T>(value: T | undefined): T {
  if (value === undefined) throw new driverKit.SourceUnreachable('not confirmed yet');
  return value;
}

// The limits of a `SET` payload are advisory (06 §5.1), so the driver refuses the value itself.
function checkAtMost(value: number, max: number): void {
  if (value > max) throw new driverKit.RejectedPayload(`${String(value)} is above ${String(max)}`);
}

const isFade = (setting: GearSetting): setting is FadeSetting =>
  setting === 'fadeTime' || setting === 'fadeRate';

const allOk = (outcomes: Outcomes): boolean => outcomes.every((outcome) => outcome.ok);

/** Throws what a `SET` with a failed frame answers (09 §3.6). */
function checkSent(outcomes: Outcomes): void {
  for (const outcome of outcomes) {
    if (outcome.ok) continue;
    if (outcome.kind === 'domain-error') {
      throw new driverKit.DomainRefusal(outcome.domainErrorKind);
    }
    if (outcome.kind === 'timeout') throw new driverKit.SourceTimeout(outcome.detail);
    throw new driverKit.SourceUnreachable(outcome.detail);
  }
}

/** A saved gear: its cache and its `dali.gear` device (18 §9.1). */
export class Gear {
  readonly #at: Tail;
  readonly #group: GroupId;
  readonly #address: DaliAddress;
  readonly #deps: GearDeps;
  readonly #cache: Cache = {};
  readonly #ramp: Ramp;
  /** The values of the record, current before the next queue entry takes its turn. */
  readonly #stored: StoredValues;
  /** What a client `SET` asks for and the bus has not yet answered. */
  readonly #pending: StoredValues = {};
  #device: BoundDevice<DaliGear['fields']> | undefined;
  #label: string | undefined;
  #halted = false;
  #removed = false;

  constructor(at: Tail, group: GroupId, shortAddr: number, stored: StoredValues, deps: GearDeps) {
    this.#at = at;
    this.#group = group;
    this.#address = { kind: 'short', address: shortAddr };
    this.#stored = { ...stored };
    this.#deps = deps;
    this.#ramp = new Ramp(deps.clock, deps.log, {
      step: (direction) => deps.send([DaliFrames[direction](this.#address)], 'set'),
      atLimit: (direction) => this.#atLimit(direction),
      readLevel: () => this.#readLevel('set'),
      dimming: (state) => this.#device?.fields.dimming?.emit(state),
    });
  }

  /** Binds the device, again when the label has changed: a label is fixed per binding (09 §3.6). */
  bind(kit: DriverKit, label: string | undefined): void {
    if (this.#device !== undefined) {
      if (label === this.#label) return;
      kit.unbindDevice(this.#at);
    }
    this.#label = label;
    const move = (direction: RampDirection) => ({
      onCall: () => {
        this.#ramp.start(direction);
        return Promise.resolve({ ok: true as const, result: undefined });
      },
    });
    this.#device = kit.bindDevice(
      this.#at,
      DaliGear,
      {
        '@': {
          onGet: () => ({ intensity: known(this.#cache.intensity) }),
          onSet: (value: DaliLevelSet) => this.#setLevel(value),
        },
        fadeTime: this.#setting('fadeTime'),
        fadeRate: this.#setting('fadeRate'),
        minLevel: this.#setting('minLevel'),
        maxLevel: this.#setting('maxLevel'),
        powerOnLevel: this.#setting('powerOnLevel'),
        systemFailureLevel: this.#setting('systemFailureLevel'),
        groups: {
          onGet: () => known(this.#cache.groups),
          onSet: (value: readonly number[]) => this.#setGroups(value),
        },
        status: { onGet: () => known(this.#cache.status) },
        dimming: { onGet: () => this.#ramp.direction },
        up: move('up'),
        down: move('down'),
        stop: {
          onCall: () => {
            this.#ramp.end();
            return Promise.resolve({ ok: true as const, result: undefined });
          },
        },
      },
      { group: this.#group, ...(label !== undefined && { label }) },
    );
  }

  unbind(kit: DriverKit): void {
    this.halt();
    this.#removed = true;
    kit.unbindDevice(this.#at);
  }

  /** Ends the ramp and the start-up of the gear; nothing more is sent for them. */
  halt(): void {
    this.#halted = true;
    this.#ramp.dispose();
  }

  levelSeen(intensity: number): void {
    if (this.#cache.intensity === intensity) return;
    this.#cache.intensity = intensity;
    this.#device?.fields['@']?.emit({ intensity });
  }

  settingSeen(setting: GearSetting, value: number): void {
    if (isFade(setting) && value > MAX_FADE) return;
    if (this.#cache[setting] === value) return;
    this.#cache[setting] = value;
    this.#device?.fields[setting]?.emit(value);
  }

  /** A tapped ADD or REMOVE; unknown groups stay unknown (18 §10). */
  groupSeen(change: GroupChange): void {
    const groups = this.#cache.groups;
    if (groups !== undefined) this.#groupsAre(withChanges(groups, [change]));
  }

  /** Reads the real groups; with one half unknown they stay unknown (18 §5.2). */
  async readGroups(priority: DaliPriority): Promise<void> {
    if (this.#halted) return;
    const low = await this.#ask(queryGroups0to7(this.#address), priority);
    if (low === undefined || 'unknown' in low) return;
    const high = await this.#ask(queryGroups8to15(this.#address), priority);
    if (high === undefined || 'unknown' in high) return;
    this.#groupsAre(groupSet([...low.groups, ...high.groups]));
  }

  /** The startup reconciliation of the gear; no level is ever pushed (18 §10.1). */
  async restore(): Promise<void> {
    await this.readGroups('poll');
    if (!this.#halted && this.#stored.groups !== undefined && this.#cache.groups !== undefined) {
      await this.#changeGroups(() => this.#pending.groups ?? this.#stored.groups, 'poll');
    }
    await this.#restoreFade('fadeTime');
    await this.#restoreFade('fadeRate');
    // A level already known is newer than what a read would bring.
    if (!this.#halted && this.#cache.intensity === undefined) await this.#readLevel('poll');
  }

  /** `restore` for other hardware at this address: what was read of the old one does not hold. */
  restoreReplaced(): Promise<void> {
    delete this.#cache.groups;
    delete this.#cache.intensity;
    return this.restore();
  }

  /** One `queryStatus` of the sparse poll (18 §10). */
  async pollStatus(): Promise<void> {
    if (this.#removed) return;
    const status = await this.#ask(queryStatus(this.#address), 'poll');
    if (status === undefined || 'unknown' in status) return;
    if (isDeepStrictEqual(this.#cache.status, status)) return;
    this.#cache.status = status;
    this.#device?.fields.status?.emit(status);
  }

  async #ask<T>(query: DaliQuery<T>, priority: DaliPriority): Promise<T | undefined> {
    const [outcome] = await this.#deps.send([query.frame], priority);
    return outcome?.ok === true ? query.decode(outcome.result.backward) : undefined;
  }

  async #readLevel(priority: DaliPriority): Promise<void> {
    const answer = await this.#ask(queryActualLevel(this.#address), priority);
    if (answer !== undefined && 'level' in answer) this.levelSeen(answer.level);
  }

  #atLimit(direction: RampDirection): boolean {
    const { intensity, minLevel, maxLevel } = this.#cache;
    if (intensity === undefined) return false;
    return direction === 'up'
      ? maxLevel !== undefined && intensity >= maxLevel
      : minLevel !== undefined && intensity <= minLevel;
  }

  /** 18 §9.2. */
  #levelFrames({ intensity, instant }: DaliLevelSet): readonly DaliFrame[] {
    const t = this.#address;
    if (intensity === 0) return [DaliFrames.off(t, { fade: !instant })];
    const dapc = DaliFrames.dapc(t, intensity);
    return instant ? [DaliFrames.enableDapcSequence(t), dapc] : [dapc];
  }

  async #setLevel(value: DaliLevelSet): Promise<DaliLevelSet> {
    checkAtMost(value.intensity, MAX_LEVEL);
    // A `SET` ends a running loop (21-01 §3.1).
    this.#ramp.end();
    const sent = this.#deps.send(this.#levelFrames(value), 'set').then(checkSent);
    this.#ramp.levelSet(
      sent.then(
        () => true,
        () => false,
      ),
    );
    await sent;
    this.levelSeen(value.intensity);
    return value;
  }

  #setting(setting: GearSetting) {
    return {
      onGet: () => known(this.#cache[setting]),
      onSet: async (value: number) => {
        if (isFade(setting)) {
          await this.#setFade(setting, value);
        } else {
          checkSent(await this.#deps.send(this.#settingFrames(setting, value), 'set'));
          this.settingSeen(setting, value);
        }
        return value;
      },
    };
  }

  #settingFrames(setting: GearSetting, value: number): readonly DaliFrame[] {
    return [DaliFrames.setDtr(value), STORE_SETTING[setting](this.#address)];
  }

  async #setFade(setting: FadeSetting, value: number): Promise<void> {
    checkAtMost(value, MAX_FADE);
    this.#pending[setting] = value;
    const settle = (ok: boolean): void => {
      if (ok) this.#stored[setting] = value;
      if (this.#pending[setting] === value) this.#pending[setting] = undefined;
    };
    try {
      const frames = this.#settingFrames(setting, value);
      checkSent(
        await this.#deps.send(frames, 'set', (outcomes) => {
          settle(allOk(outcomes));
        }),
      );
    } finally {
      // Nothing is left to do, unless the queue threw.
      if (this.#pending[setting] === value) this.#pending[setting] = undefined;
    }
    this.settingSeen(setting, value);
    await this.#deps.store({ [setting]: value });
  }

  async #restoreFade(setting: FadeSetting): Promise<void> {
    if (this.#halted || this.#stored[setting] === undefined) return;
    let value: number | undefined;
    await this.#deps.send(
      // Taken at the entry's turn: a client `SET` that went before must not be undone.
      () => {
        value = this.#pending[setting] ?? this.#stored[setting];
        return value === undefined ? [] : this.#settingFrames(setting, value);
      },
      'poll',
      (outcomes) => {
        if (value !== undefined && allOk(outcomes)) this.settingSeen(setting, value);
      },
    );
  }

  #groupsAre(groups: readonly number[]): void {
    if (isDeepStrictEqual(this.#cache.groups, groups)) return;
    this.#cache.groups = groups;
    this.#device?.fields.groups?.emit(groups);
  }

  /**
   * Sends the difference between the real groups and `wanted`, both taken when the entry's turn
   * comes. The cache follows the frames that succeeded.
   */
  #changeGroups(
    wanted: () => readonly number[] | undefined,
    priority: DaliPriority,
    settled?: EntrySettled,
  ): Promise<Outcomes> {
    let changes: readonly GroupChange[] = [];
    return this.#deps.send(
      () => {
        const real = this.#cache.groups;
        const target = wanted();
        changes = real === undefined || target === undefined ? [] : groupChanges(real, target);
        return changes.map((change) => groupFrame(this.#address, change));
      },
      priority,
      (outcomes) => {
        const done = changes.slice(0, outcomes.filter((outcome) => outcome.ok).length);
        const real = this.#cache.groups;
        if (real !== undefined) this.#groupsAre(withChanges(real, done));
        settled?.(outcomes);
      },
    );
  }

  async #setGroups(value: readonly number[]): Promise<readonly number[]> {
    for (const group of value) checkAtMost(group, MAX_GROUP);
    const groups = groupSet(value);
    this.#pending.groups = groups;
    try {
      if (this.#cache.groups === undefined) await this.readGroups('set');
      if (this.#cache.groups === undefined) {
        throw new driverKit.SourceUnreachable('the groups of the gear are unknown');
      }
      const sent = this.#changeGroups(
        () => groups,
        'set',
        (outcomes) => {
          if (!allOk(outcomes)) return;
          this.#stored.groups = groups;
          if (this.#pending.groups === groups) delete this.#pending.groups;
        },
      );
      checkSent(await sent);
    } finally {
      if (this.#pending.groups === groups) delete this.#pending.groups;
    }
    await this.#deps.store({ groups });
    return groups;
  }
}
