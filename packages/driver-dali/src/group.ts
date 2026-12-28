import type { DriverKit } from '@kapsle/driver-kit';
import type { BoundDevice, GroupId, Tail } from '@kapsle/module-sdk';

import { Control, known, type ControlDeps, type FadeValues, type Limits } from './control.js';
import { DaliGroup } from './dali-group.js';
import type { Gear } from './gear.js';
import type { RampDirection } from './ramp.js';
import type { GearSetting } from './tapped-change.js';

export interface GroupDeps extends ControlDeps {
  /** The saved gears of the bus. */
  readonly gears: () => readonly Gear[];
  /** Writes the record of this group and those of `members` at once (18 §11.1). */
  readonly store: (values: FadeValues, members: readonly number[]) => Promise<void>;
}

/** One of the 16 groups of a bus: its cache and its `dali.group` device (18 §9.4). */
export class Group extends Control {
  readonly #number: number;
  readonly #gears: GroupDeps['gears'];
  readonly #store: GroupDeps['store'];
  /** `levelMark` of the members at the last frame of the loop. */
  #marks: ReadonlyMap<Gear, number> = new Map();
  #device: BoundDevice<DaliGroup['fields']> | undefined;

  constructor(group: number, stored: FadeValues, deps: GroupDeps) {
    super({ kind: 'group', group }, stored, deps);
    this.#number = group;
    this.#gears = deps.gears;
    this.#store = deps.store;
  }

  bind(kit: DriverKit, at: Tail, group: GroupId): void {
    this.#device = kit.bindDevice(
      at,
      DaliGroup,
      {
        ...this.controlHandlers(),
        minLevel: { onGet: () => known(this.limits().minLevel) },
        maxLevel: { onGet: () => known(this.limits().maxLevel) },
      },
      { group },
    );
  }

  /** The current members (18 §9.4). */
  members(): readonly Gear[] {
    return this.#gears().filter((gear) => gear.isMemberOf(this.#number));
  }

  /** The re-push of the record; a level is never pushed (18 §10.1). */
  async restore(): Promise<void> {
    await this.restoreFade('fadeTime');
    await this.restoreFade('fadeRate');
  }

  // A group has no limits of its own.
  override settingSeen(setting: GearSetting, value: number): void {
    if (setting !== 'minLevel' && setting !== 'maxLevel') super.settingSeen(setting, value);
  }

  protected override followers(): readonly Gear[] {
    return this.members();
  }

  /** One gear at a time: all at once would fill the queue (18 §3.1). */
  protected override async prepareFade(): Promise<void> {
    for (const gear of this.#gears()) {
      if (gear.groupsUnknown) await gear.readGroups('set');
    }
  }

  /** The level is unknown from the first frame of a loop, with no event (18 §9.4). */
  protected override async step(direction: RampDirection): Promise<void> {
    await super.step(direction);
    delete this.cache.intensity;
    this.#marks = new Map(this.members().map((gear) => [gear, gear.levelMark]));
  }

  /** Asks each member; a group query would be garbled when they differ (18 §9.4). */
  protected async reconcileLevel(signal: AbortSignal): Promise<void> {
    const mark = this.ramp.mark;
    const levels: (number | undefined)[] = [];
    for (const gear of this.members()) {
      levels.push(await gear.levelAfterGroup(this.#marks.get(gear), signal));
      if (signal.aborted) return;
    }
    const [first] = levels;
    if (first === undefined || levels.some((level) => level !== first)) return;
    if (mark === this.ramp.mark) this.levelSeen(first);
  }

  /** Unknown with no member, or while one member's limit is unknown (18 §9.4). */
  protected limits(): Limits {
    const members = this.members();
    const over = (
      pick: (...levels: number[]) => number,
      level: (gear: Gear) => number | undefined,
    ): number | undefined => {
      const levels = members.map(level).filter((value) => value !== undefined);
      return levels.length === 0 || levels.length < members.length ? undefined : pick(...levels);
    };
    return {
      minLevel: over(Math.min, (gear) => gear.minLevel),
      maxLevel: over(Math.max, (gear) => gear.maxLevel),
    };
  }

  protected emitLevel(intensity: number): void {
    this.#device?.fields['@']?.emit({ intensity });
  }

  protected emitSetting(setting: GearSetting, value: number): void {
    if (setting === 'minLevel' || setting === 'maxLevel') return;
    this.#device?.fields[setting]?.emit(value);
  }

  protected emitDimming(state: RampDirection | 'none'): void {
    this.#device?.fields.dimming?.emit(state);
  }

  protected record(values: FadeValues, followers: readonly Control[]): Promise<void> {
    const members = this.#gears().filter((gear) => followers.includes(gear));
    return this.#store(
      values,
      members.map((gear) => gear.shortAddr),
    );
  }
}
