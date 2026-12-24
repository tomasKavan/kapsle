import {
  driverId,
  tail,
  type DeviceRef,
  type DriverKitChange,
  type DriverKitIntrospection,
  type Generation,
  type IntrospectAnswer,
  type IntrospectionSource,
  type KindEntry,
  type Tail,
} from '../index.js';

export const DI: KindEntry = {
  fields: {
    '@': { shape: 'reading', subscribe: true, schema: { type: 'primitive', format: 'bool' } },
  },
};

export const AO: KindEntry = {
  fields: {
    '@': { shape: 'channel', subscribe: false, schema: { type: 'primitive', format: 'uint16' } },
  },
};

export const ref = (name: string, kind = 'DI', label?: string): DeviceRef => ({
  tail: tail(name),
  kind,
  ...(label === undefined ? {} : { label }),
});

interface Entry {
  readonly devices: Readonly<Record<Tail, DeviceRef | null>>;
  readonly kinds?: Readonly<Record<string, KindEntry>>;
}

/**
 * A scripted `IntrospectionSource` of one driver: `change` moves the table and tells the watchers,
 * or does not (a dropped change). `get(since)` answers the merged change (09 §3.10).
 */
export class FixtureSource implements IntrospectionSource {
  /** `watch`, `get` and `unwatch`, in the order they happened. */
  readonly log: string[] = [];
  readonly gets: (Generation | undefined)[] = [];
  readonly #watchers = new Set<(a: IntrospectAnswer) => void>();
  readonly #devices = new Map<Tail, DeviceRef>();
  readonly #kinds = new Map<string, KindEntry>();
  #history: Entry[] = [];
  #epoch = 'e1';
  #held: (() => void) | undefined;
  #hold = false;

  constructor(devices: readonly DeviceRef[] = [], kinds: Record<string, KindEntry> = { DI }) {
    for (const device of devices) this.#devices.set(device.tail, device);
    for (const [name, kind] of Object.entries(kinds)) this.#kinds.set(name, kind);
  }

  get generation(): Generation {
    return { epoch: this.#epoch, n: this.#history.length };
  }

  get watchers(): number {
    return this.#watchers.size;
  }

  full(): DriverKitIntrospection {
    const devices = [...this.#devices.values()];
    return {
      driverId: driverId('drv'),
      driverTypeName: 'fixture',
      type: 'driver-kit',
      form: 'full',
      generation: this.generation,
      kinds: Object.fromEntries(
        [...this.#kinds].filter(([name]) => devices.some((d) => d.kind === name)),
      ),
      devices,
    };
  }

  /** The next `get` answers with the table as it is now, but only on `release()`. */
  holdNextGet(): void {
    this.#hold = true;
  }

  release(): void {
    this.#held?.();
  }

  get(since?: Generation): Promise<IntrospectAnswer> {
    this.log.push('get');
    this.gets.push(since);
    const answer = since?.epoch === this.#epoch ? this.#since(since.n) : this.full();
    if (!this.#hold) return Promise.resolve(answer);
    this.#hold = false;
    return new Promise((resolve) => {
      this.#held = () => {
        resolve(answer);
      };
    });
  }

  watch(onAnswer: (a: IntrospectAnswer) => void): () => void {
    this.log.push('watch');
    this.#watchers.add(onAnswer);
    return () => {
      this.log.push('unwatch');
      this.#watchers.delete(onAnswer);
    };
  }

  /** Binds (a `DeviceRef`) or unbinds (`null`) tails; `kinds` are the ones first bound here. */
  change(
    devices: Readonly<Record<string, DeviceRef | null>>,
    opts: { kinds?: Record<string, KindEntry>; dropped?: boolean } = {},
  ): DriverKitChange {
    const from = this.generation;
    for (const [name, device] of Object.entries(devices)) {
      if (device === null) this.#devices.delete(tail(name));
      else this.#devices.set(tail(name), device);
    }
    for (const [name, kind] of Object.entries(opts.kinds ?? {})) this.#kinds.set(name, kind);
    const entry: Entry = {
      devices: Object.fromEntries(Object.entries(devices).map(([n, d]) => [tail(n), d])),
      ...(opts.kinds && { kinds: opts.kinds }),
    };
    this.#history.push(entry);
    const answer = this.#answer(from, entry);
    if (opts.dropped !== true) this.push(answer);
    return answer;
  }

  /** A new process: a new epoch, `n` from 0, the same table. */
  restart(): void {
    this.#epoch = 'e2';
    this.#history = [];
  }

  push(answer: IntrospectAnswer): void {
    for (const watcher of this.#watchers) watcher(answer);
  }

  #since(n: number): DriverKitChange {
    const merged = this.#history.slice(n).reduce<Entry>(
      (all, entry) => ({
        devices: { ...all.devices, ...entry.devices },
        kinds: { ...all.kinds, ...entry.kinds },
      }),
      { devices: {} },
    );
    return this.#answer({ epoch: this.#epoch, n }, merged);
  }

  #answer(from: Generation, entry: Entry): DriverKitChange {
    return {
      driverId: driverId('drv'),
      type: 'driver-kit',
      form: 'change',
      from,
      to: this.generation,
      ...entry,
    };
  }
}
