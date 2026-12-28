import { Values, type KvClient, type Logger, type ValueType } from '@kapsle/module-sdk';

/** What the kv-store holds per saved gear (18 §11.1). */
export interface GearRecord {
  readonly label?: string | undefined;
  readonly fadeTime?: number | undefined;
  readonly fadeRate?: number | undefined;
  readonly groups?: readonly number[] | undefined;
}

const GearRecordCodec: ValueType<GearRecord> = Values.struct({
  label: Values.optional(Values.string()),
  fadeTime: Values.optional(Values.uint8({ min: 0, max: 15 })),
  fadeRate: Values.optional(Values.uint8({ min: 0, max: 15 })),
  groups: Values.optional(Values.array(Values.uint8({ min: 0, max: 15 }))),
});

export interface SavedGear {
  readonly busIndex: number;
  readonly shortAddr: number;
  readonly record: GearRecord;
}

/** The key of a record is the tail of its device. */
const key = (busIndex: number, shortAddr: number): string =>
  `bus.${String(busIndex)}.gear.${String(shortAddr)}`;

const GEAR_KEY = /^bus\.(\d+)\.gear\.(\d+)$/;

/** The records of the saved gears (18 §11.1). */
export class GearRecords {
  readonly #kv: KvClient;
  readonly #log: Logger;
  #last: Promise<unknown> = Promise.resolve();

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
      const record = await this.#read(found);
      if (record !== undefined) saved.push({ busIndex, shortAddr, record });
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
      const old = await this.#read(at);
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
      const old = await this.#read(at);
      if (old !== undefined) await this.#write(at, { ...old, ...values });
    });
  }

  delete(busIndex: number, shortAddr: number): Promise<void> {
    return this.#inTurn(async () => {
      await this.#kv.delete(key(busIndex, shortAddr));
    });
  }

  /** One change at a time: two that read the same old record would lose one of them. */
  #inTurn<T>(change: () => Promise<T>): Promise<T> {
    const next = this.#last.then(change);
    // The caller of the failed change gets its error; the next one runs all the same.
    this.#last = next.catch(() => undefined);
    return next;
  }

  async #write(at: string, record: GearRecord): Promise<GearRecord> {
    await this.#kv.set(at, GearRecordCodec.codec.encode(record));
    return record;
  }

  async #read(at: string) {
    const value = await this.#kv.get(at);
    if (value === undefined) return undefined;
    if (GearRecordCodec.codec.validate(value)) return GearRecordCodec.codec.decode(value);
    this.#log.warn('a gear record cannot be read', { key: at });
    return undefined;
  }
}
