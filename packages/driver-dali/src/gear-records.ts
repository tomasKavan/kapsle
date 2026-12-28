import { Values, type KvClient, type KvOp, type Logger, type ValueType } from '@kapsle/module-sdk';

import { inTurn } from './in-turn.js';

/** What the kv-store holds per saved gear (18 §11.1). */
export interface GearRecord {
  readonly label?: string | undefined;
  readonly fadeTime?: number | undefined;
  readonly fadeRate?: number | undefined;
  readonly groups?: readonly number[] | undefined;
}

/** What the kv-store holds per group whose `fadeTime` or `fadeRate` was set (18 §11.1). */
export interface GroupRecord {
  readonly fadeTime?: number | undefined;
  readonly fadeRate?: number | undefined;
}

const fade = Values.optional(Values.uint8({ min: 0, max: 15 }));

const GearRecordCodec: ValueType<GearRecord> = Values.struct({
  label: Values.optional(Values.string()),
  fadeTime: fade,
  fadeRate: fade,
  groups: Values.optional(Values.array(Values.uint8({ min: 0, max: 15 }))),
});

const GroupRecordCodec: ValueType<GroupRecord> = Values.struct({
  fadeTime: fade,
  fadeRate: fade,
});

export interface SavedGear {
  readonly busIndex: number;
  readonly shortAddr: number;
  readonly record: GearRecord;
}

export interface SavedGroup {
  readonly busIndex: number;
  readonly group: number;
  readonly record: GroupRecord;
}

/** The key of a record is the tail of its device. */
const key = (busIndex: number, shortAddr: number): string =>
  `bus.${String(busIndex)}.gear.${String(shortAddr)}`;

const groupKey = (busIndex: number, group: number): string =>
  `bus.${String(busIndex)}.group.${String(group)}`;

const GEAR_KEY = /^bus\.(\d+)\.gear\.(\d+)$/;
const GROUP_KEY = /^bus\.(\d+)\.group\.(\d+)$/;

/** The records of the saved gears and of the groups (18 §11.1). */
export class GearRecords {
  readonly #kv: KvClient;
  readonly #log: Logger;
  /** One change at a time: two that read the same old record would lose one of them. */
  readonly #inTurn = inTurn();

  constructor(kv: KvClient, log: Logger) {
    this.#kv = kv;
    this.#log = log;
  }

  /** Every saved gear; a record that cannot be read is logged and left out. */
  async list(): Promise<readonly SavedGear[]> {
    const saved: SavedGear[] = [];
    for (const found of await this.#kv.list()) {
      const match = GEAR_KEY.exec(found);
      if (match === null) continue;
      const busIndex = Number(match[1]);
      const shortAddr = Number(match[2]);
      if (shortAddr > 63) continue;
      const record = await this.#read(found, GearRecordCodec);
      if (record !== undefined) saved.push({ busIndex, shortAddr, record });
    }
    return saved;
  }

  /** Every stored group; a record that cannot be read is logged and left out. */
  async listGroups(): Promise<readonly SavedGroup[]> {
    const saved: SavedGroup[] = [];
    for (const found of await this.#kv.list()) {
      const match = GROUP_KEY.exec(found);
      if (match === null) continue;
      const record = await this.#read(found, GroupRecordCodec);
      if (record === undefined) continue;
      saved.push({ busIndex: Number(match[1]), group: Number(match[2]), record });
    }
    return saved;
  }

  /**
   * Creates the record, or changes its label and keeps the rest.
   *
   * @returns the record now stored
   */
  save(gear: {
    readonly busIndex: number;
    readonly shortAddr: number;
    readonly label: string | undefined;
  }): Promise<GearRecord> {
    const at = key(gear.busIndex, gear.shortAddr);
    return this.#inTurn(async () => {
      const old = await this.#read(at, GearRecordCodec);
      return this.#write(at, {
        label: gear.label ?? old?.label,
        fadeTime: old?.fadeTime,
        fadeRate: old?.fadeRate,
        groups: old?.groups,
      });
    });
  }

  /** Writes values into the record of a saved gear; a gear without one gets none (18 §11.1). */
  update(
    busIndex: number,
    shortAddr: number,
    values: Partial<Omit<GearRecord, 'label'>>,
  ): Promise<void> {
    const at = key(busIndex, shortAddr);
    return this.#inTurn(async () => {
      const old = await this.#read(at, GearRecordCodec);
      if (old !== undefined) await this.#write(at, { ...old, ...values });
    });
  }

  /** Writes `values` into the record of a group and into those of `members`, in one `batch`. */
  updateGroup(
    busIndex: number,
    group: number,
    values: GroupRecord,
    members: readonly number[],
  ): Promise<void> {
    const at = groupKey(busIndex, group);
    return this.#inTurn(async () => {
      const old = await this.#read(at, GroupRecordCodec);
      const value = GroupRecordCodec.codec.encode({ ...old, ...values });
      const ops: KvOp[] = [{ op: 'set', key: at, value }];
      for (const shortAddr of members) {
        const gear = key(busIndex, shortAddr);
        const record = await this.#read(gear, GearRecordCodec);
        if (record === undefined) continue;
        const changed = GearRecordCodec.codec.encode({ ...record, ...values });
        ops.push({ op: 'set', key: gear, value: changed });
      }
      await this.#kv.batch(ops);
    });
  }

  delete(busIndex: number, shortAddr: number): Promise<void> {
    return this.#inTurn(async () => {
      await this.#kv.delete(key(busIndex, shortAddr));
    });
  }

  async #write(at: string, record: GearRecord): Promise<GearRecord> {
    await this.#kv.set(at, GearRecordCodec.codec.encode(record));
    return record;
  }

  async #read<T>(at: string, type: ValueType<T>): Promise<T | undefined> {
    const value = await this.#kv.get(at);
    if (value === undefined) return undefined;
    if (type.codec.validate(value)) return type.codec.decode(value);
    this.#log.warn('a record cannot be read', { key: at });
    return undefined;
  }
}
