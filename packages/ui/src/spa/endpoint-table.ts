import type {
  DeviceRef,
  DriverKitChange,
  DriverKitIntrospection,
  KindEntry,
} from '@kapsle/module-sdk';

/** The type of one driver and the tails its introspection lists (09 §4). A change makes a new one. */
export class EndpointTable {
  readonly driverTypeName: string;
  readonly #kinds: ReadonlyMap<string, KindEntry>;
  readonly #devices: ReadonlyMap<string, DeviceRef>;
  readonly #tails: ReadonlySet<string>;

  private constructor(
    driverTypeName: string,
    kinds: ReadonlyMap<string, KindEntry>,
    devices: ReadonlyMap<string, DeviceRef>,
  ) {
    this.driverTypeName = driverTypeName;
    this.#kinds = kinds;
    this.#devices = devices;
    this.#tails = new Set(
      [...devices.values()].flatMap(({ tail, kind, unbound = [] }) =>
        Object.keys(kinds.get(kind)?.fields ?? {})
          .filter((field) => !unbound.includes(field))
          // `@` is the device's own tail (09 §3.4)
          .map((field) => (field === '@' ? tail : `${tail}.${field}`)),
      ),
    );
  }

  static of({ driverTypeName, kinds, devices }: DriverKitIntrospection): EndpointTable {
    return new EndpointTable(
      driverTypeName,
      new Map(Object.entries(kinds)),
      new Map(devices.map((ref) => [ref.tail, ref])),
    );
  }

  with(change: DriverKitChange): EndpointTable {
    const devices = new Map(this.#devices);
    for (const [tail, ref] of Object.entries<DeviceRef | null>(change.devices)) {
      if (ref === null) devices.delete(tail);
      else devices.set(tail, ref);
    }
    return new EndpointTable(
      this.driverTypeName,
      new Map([...this.#kinds, ...Object.entries(change.kinds ?? {})]),
      devices,
    );
  }

  has(tail: string): boolean {
    return this.#tails.has(tail);
  }
}
