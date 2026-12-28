import { isDeepStrictEqual } from 'node:util';

import { driverKit, type DriverKit } from '@kapsle/driver-kit';
import type { BoundDevice, CallOutcome, Clock, GroupId, Logger, Tail } from '@kapsle/module-sdk';

import type { DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import { DaliGear } from './dali-gear.js';
import type { DaliLevelSet } from './dali-level-set.js';
import type { DaliPriority } from './dali-priority.js';
import type { DaliAddress, DaliBusTransaction, DaliFrame } from './frame-model.js';
import { DaliFrames } from './frames.js';
import { queryActualLevel, queryStatus, type DaliQuery, type DaliStatusBits } from './queries.js';
import { Ramp, type RampDirection } from './ramp.js';
import { STORE_SETTING, type GearSetting } from './tapped-change.js';

/** Sends one entry through the queue of the gear's bus (18 §3.1). */
export type SendEntry = (
  frames: readonly DaliFrame[],
  priority: DaliPriority,
) => Promise<readonly CallOutcome<DaliBusTransaction, DaliBusExceptionKind>[]>;

export interface GearDeps {
  readonly clock: Clock;
  readonly log: Logger;
  readonly send: SendEntry;
}

/** The highest level, and the highest fade time or rate (18 §9.1). */
const MAX_LEVEL = 254;
const MAX_FADE = 15;

/** What is confirmed of a gear; a member never confirmed is absent (18 §10). */
type Cache = { -readonly [K in GearSetting]?: number } & {
  intensity?: number;
  status?: DaliStatusBits;
};

function known<T>(value: T | undefined): T {
  if (value === undefined) throw new driverKit.SourceUnreachable('not confirmed yet');
  return value;
}

// The limits of a `SET` payload are advisory (06 §5.1), so the driver refuses the value itself.
function checkAtMost(value: number, max: number): void {
  if (value > max) throw new driverKit.RejectedPayload(`${String(value)} is above ${String(max)}`);
}

const isFade = (setting: GearSetting): boolean => setting === 'fadeTime' || setting === 'fadeRate';

/** A saved gear: its cache and its `dali.gear` device (18 §9.1). */
export class Gear {
  readonly #at: Tail;
  readonly #group: GroupId;
  readonly #address: DaliAddress;
  readonly #deps: GearDeps;
  readonly #cache: Cache = {};
  readonly #ramp: Ramp;
  #device: BoundDevice<DaliGear['fields']> | undefined;
  #label: string | undefined;
  #removed = false;

  constructor(at: Tail, group: GroupId, shortAddr: number, deps: GearDeps) {
    this.#at = at;
    this.#group = group;
    this.#address = { kind: 'short', address: shortAddr };
    this.#deps = deps;
    this.#ramp = new Ramp(deps.clock, deps.log, {
      step: (direction) => deps.send([DaliFrames[direction](this.#address)], 'set'),
      atLimit: (direction) => this.#atLimit(direction),
      readLevel: () => this.#readLevel(),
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
          onGet: () => {
            throw new Error('NotImplemented: groups');
          },
          onSet: () => Promise.reject(new Error('NotImplemented: groups')),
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

  /** Ends the ramp of the gear; nothing more is sent for it. */
  halt(): void {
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

  async #readLevel(): Promise<void> {
    const answer = await this.#ask(queryActualLevel(this.#address), 'set');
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
    const sent = this.#write(this.#levelFrames(value));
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
        if (isFade(setting)) checkAtMost(value, MAX_FADE);
        await this.#write([DaliFrames.setDtr(value), STORE_SETTING[setting](this.#address)]);
        this.settingSeen(setting, value);
        return value;
      },
    };
  }

  /** Sends a `SET`; a failed frame is thrown as what the `SET` answers (09 §3.6). */
  async #write(frames: readonly DaliFrame[]): Promise<void> {
    const outcomes = await this.#deps.send(frames, 'set');
    for (const outcome of outcomes) {
      if (outcome.ok) continue;
      if (outcome.kind === 'domain-error') {
        throw new driverKit.DomainRefusal(outcome.domainErrorKind);
      }
      if (outcome.kind === 'timeout') throw new driverKit.SourceTimeout(outcome.detail);
      throw new driverKit.SourceUnreachable(outcome.detail);
    }
  }
}
