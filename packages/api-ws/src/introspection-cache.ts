import type { DriverId, Generation, LanguageTag, Value } from '@kapsle/module-sdk';

interface Entry {
  readonly driver: DriverId;
  readonly generation: Generation;
  readonly payload: Value;
}

const isSame = (a: Generation, b: Generation): boolean => a.epoch === b.epoch && a.n === b.n;

/** One resolved introspection per `(driver, generation, langs)`, least recently used out (32 §5). */
export class IntrospectionCache {
  private readonly entries = new Map<string, Entry>();

  constructor(private readonly maxEntries: number) {}

  get(
    driver: DriverId,
    generation: Generation,
    langs: readonly LanguageTag[],
    resolve: () => Value,
  ): Value {
    const key = JSON.stringify([driver, generation.epoch, generation.n, langs]);
    const entry = this.entries.get(key) ?? { driver, generation, payload: resolve() };
    // a `Map` keeps the order of insertion, so the oldest key is the least recently used
    this.entries.delete(key);
    this.entries.set(key, entry);
    for (const oldest of this.entries.keys()) {
      if (this.entries.size <= this.maxEntries) break;
      this.entries.delete(oldest);
    }
    return entry.payload;
  }

  /** Drops what is not of `generation`; all of the driver's when it has none any more. */
  keepOnly(driver: DriverId, generation: Generation | undefined): void {
    for (const [key, entry] of this.entries) {
      if (entry.driver !== driver) continue;
      if (generation === undefined || !isSame(entry.generation, generation)) {
        this.entries.delete(key);
      }
    }
  }
}
