import { Values, type KvClient, type Logger, type ValueType } from '@kapsle/module-sdk';

import type { AdoptedOnewireDevice } from './adopted-onewire-device.js';

const RecordType: ValueType<AdoptedOnewireDevice> = Values.struct({
  label: Values.optional(Values.string()),
  endpoints: Values.optional(
    Values.record(
      Values.struct({
        enabled: Values.optional(Values.bool()),
        scanFactor: Values.optional(Values.uint16({ min: 1 })),
      }),
    ),
  ),
});

const PREFIX = 'adopted.';
const KEY = /^adopted\.([0-9A-F]{14})$/;

/** The records of the adopted devices in the kv-store, by ROM id (16 §5). */
export class AdoptedRecords {
  readonly #kv: KvClient;
  readonly #log: Logger;

  constructor(kv: KvClient, log: Logger) {
    this.#kv = kv;
    this.#log = log;
  }

  /** Every record; one that cannot be read is logged, left out and kept. */
  async list(): Promise<ReadonlyMap<string, AdoptedOnewireDevice>> {
    const found = new Map<string, AdoptedOnewireDevice>();
    for (const key of await this.#kv.list()) {
      const romId = KEY.exec(key)?.[1];
      if (romId === undefined) continue;
      const value = await this.#kv.get(key);
      if (value === undefined) continue;
      if (RecordType.codec.validate(value)) found.set(romId, RecordType.codec.decode(value));
      else this.#log.warn('a record cannot be read', { key });
    }
    return found;
  }

  async set(romId: string, record: AdoptedOnewireDevice): Promise<void> {
    await this.#kv.set(`${PREFIX}${romId}`, RecordType.codec.encode(record));
  }

  async delete(romId: string): Promise<void> {
    await this.#kv.delete(`${PREFIX}${romId}`);
  }
}
