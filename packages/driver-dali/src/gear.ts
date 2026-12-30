import { isDeepStrictEqual } from 'node:util';

import { driverKit, type DriverKit } from '@kapsle/driver-kit';
import type { BoundDevice, GroupId, Tail } from '@kapsle/module-sdk';

import {
  allOk,
  checkAtMost,
  checkSent,
  Control,
  known,
  type ControlDeps,
  type FadeValues,
  type Limits,
  type Outcomes,
} from './control.js';
import { DaliGear } from './dali-gear.js';
import type { DaliPriority } from './dali-priority.js';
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
import type { EntrySettled } from './queue.js';
import type { RampDirection } from './ramp.js';
import type { GearSetting } from './tapped-change.js';

/** The values of a record that start-up pushes to the gear (18 §10.1). */
export interface StoredValues extends FadeValues {
  groups?: readonly number[] | undefined;
}

export interface GearDeps extends ControlDeps {
  /** Writes values into the record of this gear (18 §11.1). */
  readonly store: (values: StoredValues) => Promise<void>;
}

/** The highest group number (18 §9.1). */
const MAX_GROUP = 15;

/** A saved gear: its cache and its `dali.gear` device (18 §9.1). */
export class Gear extends Control {
  readonly shortAddr: number;
  readonly #at: Tail;
  readonly #group: GroupId;
  readonly #store: GearDeps['store'];
  #groups: readonly number[] | undefined;
  #status: DaliStatusBits | undefined;
  #storedGroups: readonly number[] | undefined;
  /** What a client `SET` of `groups` asks for and the bus has not yet answered. */
  #pendingGroups: readonly number[] | undefined;
  #device: BoundDevice<DaliGear['fields']> | undefined;
  #label: string | undefined;
  #removed = false;

  constructor(at: Tail, group: GroupId, shortAddr: number, stored: StoredValues, deps: GearDeps) {
    super({ kind: 'short', address: shortAddr }, stored, deps);
    this.shortAddr = shortAddr;
    this.#at = at;
    this.#group = group;
    this.#store = deps.store;
    this.#storedGroups = stored.groups;
  }

  /** Binds the device, again when the label has changed: a label is fixed per binding (09 §3.6). */
  bind(kit: DriverKit, label: string | undefined): void {
    if (this.#device !== undefined) {
      if (label === this.#label) return;
      kit.unbindDevice(this.#at);
    }
    this.#label = label;
    this.#device = kit.bindDevice(
      this.#at,
      DaliGear,
      {
        ...this.controlHandlers(),
        minLevel: this.setting('minLevel'),
        maxLevel: this.setting('maxLevel'),
        groups: {
          onGet: () => known(this.#groups),
          onSet: (value: readonly number[]) => this.#setGroups(value),
        },
        status: { onGet: () => known(this.#status) },
      },
      { group: this.#group, ...(label !== undefined && { label }) },
    );
  }

  unbind(kit: DriverKit): void {
    this.halt();
    this.#removed = true;
    kit.unbindDevice(this.#at);
  }

  /** By its real groups or, while those are unknown, by its record (18 §9.4). */
  isMemberOf(group: number): boolean {
    return (this.#groups ?? this.#storedGroups)?.includes(group) === true;
  }

  get groupsUnknown(): boolean {
    return this.#groups === undefined;
  }

  get minLevel(): number | undefined {
    return this.cache.minLevel;
  }

  get maxLevel(): number | undefined {
    return this.cache.maxLevel;
  }

  /** Changes with each `SET` of the level that succeeds and each new loop of the gear. */
  get levelMark(): number {
    return this.ramp.mark;
  }

  /**
   * The level query after a group's `up`/`down`.
   *
   * @param mark `levelMark` at the last frame of the group's loop
   * @returns the level answered; `undefined` when none was, or when no query is due (18 §9.3)
   */
  async levelAfterGroup(
    mark: number | undefined,
    signal: AbortSignal,
  ): Promise<number | undefined> {
    // A query behind a `SET` under way would read the level mid-fade.
    await this.ramp.setsSettled();
    if (signal.aborted || this.halted || this.ramp.direction !== 'none') return undefined;
    if (mark !== undefined && mark !== this.ramp.mark) return undefined;
    return this.#readLevel('set');
  }

  /** A tapped ADD or REMOVE; unknown groups stay unknown (18 §10). */
  groupSeen(change: GroupChange): void {
    if (this.#groups !== undefined) this.#groupsAre(withChanges(this.#groups, [change]));
  }

  /** Reads the real groups; with one half unknown they stay unknown (18 §5.2). */
  async readGroups(priority: DaliPriority): Promise<void> {
    if (this.halted) return;
    const low = await this.#ask(queryGroups0to7(this.address), priority);
    if (low === undefined || 'unknown' in low) return;
    const high = await this.#ask(queryGroups8to15(this.address), priority);
    if (high === undefined || 'unknown' in high) return;
    this.#groupsAre(groupSet([...low.groups, ...high.groups]));
  }

  /**
   * The startup reconciliation of the gear, after its groups were read; no level is ever pushed
   * (18 §10.1).
   */
  async restore(): Promise<void> {
    if (!this.halted && this.#storedGroups !== undefined && this.#groups !== undefined) {
      await this.#changeGroups(() => this.#pendingGroups ?? this.#storedGroups, 'poll');
    }
    await this.restoreFade('fadeTime');
    await this.restoreFade('fadeRate');
    // A level already known is newer than what a read would bring.
    if (!this.halted && this.cache.intensity === undefined) await this.#readLevel('poll');
  }

  /** `restore` for other hardware at this address: what was read of the old one does not hold. */
  async restoreReplaced(): Promise<void> {
    this.cache = {};
    this.#groups = undefined;
    this.#status = undefined;
    await this.readGroups('poll');
    await this.restore();
  }

  /** One `queryStatus` of the sparse poll (18 §10). */
  async pollStatus(): Promise<void> {
    if (this.#removed) return;
    const status = await this.#ask(queryStatus(this.address), 'poll');
    if (status === undefined || 'unknown' in status) return;
    if (isDeepStrictEqual(this.#status, status)) return;
    this.#status = status;
    this.#device?.fields.status?.emit(status);
  }

  protected emitLevel(intensity: number): void {
    this.#device?.fields['@']?.emit({ intensity });
  }

  protected emitSetting(setting: GearSetting, value: number): void {
    this.#device?.fields[setting]?.emit(value);
  }

  protected emitDimming(state: RampDirection | 'none'): void {
    this.#device?.fields.dimming?.emit(state);
  }

  protected async reconcileLevel(): Promise<void> {
    await this.#readLevel('set');
  }

  protected limits(): Limits {
    return { minLevel: this.minLevel, maxLevel: this.maxLevel };
  }

  protected record(values: FadeValues): Promise<void> {
    return this.#store(values);
  }

  async #ask<T>(query: DaliQuery<T>, priority: DaliPriority): Promise<T | undefined> {
    const [outcome] = await this.deps.send([query.frame], priority);
    return outcome?.ok === true ? query.decode(outcome.result.backward) : undefined;
  }

  async #readLevel(priority: DaliPriority): Promise<number | undefined> {
    const answer = await this.#ask(queryActualLevel(this.address), priority);
    if (answer === undefined || !('level' in answer)) return undefined;
    this.levelSeen(answer.level);
    return answer.level;
  }

  #groupsAre(groups: readonly number[]): void {
    if (isDeepStrictEqual(this.#groups, groups)) return;
    this.#groups = groups;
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
    return this.deps.send(
      () => {
        const real = this.#groups;
        const target = wanted();
        changes = real === undefined || target === undefined ? [] : groupChanges(real, target);
        return changes.map((change) => groupFrame(this.address, change));
      },
      priority,
      (outcomes) => {
        const sent = changes.slice(0, outcomes.filter((outcome) => outcome.ok).length);
        if (this.#groups !== undefined) this.#groupsAre(withChanges(this.#groups, sent));
        settled?.(outcomes);
      },
    );
  }

  async #setGroups(value: readonly number[]): Promise<readonly number[]> {
    for (const group of value) checkAtMost(group, MAX_GROUP);
    const groups = groupSet(value);
    this.#pendingGroups = groups;
    try {
      if (this.#groups === undefined) await this.readGroups('set');
      if (this.#groups === undefined) {
        throw new driverKit.SourceUnreachable('the groups of the gear are unknown');
      }
      const sent = this.#changeGroups(
        () => groups,
        'set',
        (outcomes) => {
          if (!allOk(outcomes)) return;
          this.#storedGroups = groups;
          if (this.#pendingGroups === groups) this.#pendingGroups = undefined;
        },
      );
      checkSent(await sent);
    } finally {
      if (this.#pendingGroups === groups) this.#pendingGroups = undefined;
    }
    await this.#store({ groups });
    return groups;
  }
}
