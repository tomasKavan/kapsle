import type { OwserverClient } from '../owserver-client.js';

/** An `owserver` in memory (16 §10.1). ROM ids are in its form: `28.67C6697351FF`. */
export class FakeOwserver implements OwserverClient {
  readonly #bus = new Map<string, Map<string, number | string>>();
  readonly #failing = new Set<string>();
  readonly #reads: { romId: string; attribute: string }[] = [];
  #down = false;

  /** Every read asked for, the failed ones too. */
  get reads(): readonly { readonly romId: string; readonly attribute: string }[] {
    return this.#reads;
  }

  /** Puts a device on the bus; a second call replaces its attributes. */
  device(romId: string, attrs: Readonly<Record<string, number | string>>): this {
    this.#bus.set(romId, new Map(Object.entries(attrs)));
    return this;
  }

  set(romId: string, attribute: string, value: number | string): void {
    const attrs = this.#bus.get(romId);
    if (attrs === undefined) throw new Error(`FakeOwserver: ${romId} is not on the bus`);
    attrs.set(attribute, value);
  }

  remove(romId: string): void {
    this.#bus.delete(romId);
  }

  /** Reads of this device fail; the others answer. */
  fail(romId: string, on = true): void {
    if (on) this.#failing.add(romId);
    else this.#failing.delete(romId);
  }

  /** `owserver` itself does not answer. */
  down(on = true): void {
    this.#down = on;
  }

  dir(): Promise<readonly string[]> {
    if (this.#down) return Promise.reject(new Error('FakeOwserver: down'));
    return Promise.resolve([...this.#bus.keys()]);
  }

  read(romId: string, attribute: string): Promise<number | string> {
    this.#reads.push({ romId, attribute });
    if (this.#down) return Promise.reject(new Error('FakeOwserver: down'));
    const attrs = this.#bus.get(romId);
    if (attrs === undefined || this.#failing.has(romId)) {
      return Promise.reject(new Error(`FakeOwserver: ${romId} does not answer`));
    }
    const value = attrs.get(attribute);
    if (value === undefined) {
      return Promise.reject(new Error(`FakeOwserver: nobody set ${romId}/${attribute}`));
    }
    return Promise.resolve(value);
  }

  /** Holds no connection. */
  close(): void {
    // Nothing to release.
  }
}
