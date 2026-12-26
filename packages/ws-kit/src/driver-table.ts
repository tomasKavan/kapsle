import { covers } from '@kapsle/client';
import type {
  DeviceRef,
  DriverKitChange,
  DriverKitIntrospection,
  FieldEntry,
  KindEntry,
} from '@kapsle/module-sdk';

/** Whether clients must never reach this field (29 §5). */
export function isForbidden(field: FieldEntry): boolean {
  return field.access?.inClients === 'forbidden';
}

/** The api's copy of one driver-kit driver's table (29 §6). A change makes a new one. */
export class DriverTable {
  /** By tail: `'@'` is the device's own tail (09 §3.4). */
  private readonly fields = new Map<string, FieldEntry>();

  private constructor(
    private readonly kinds: ReadonlyMap<string, KindEntry>,
    private readonly devices: ReadonlyMap<string, DeviceRef>,
  ) {
    for (const [tail, ref] of devices) {
      for (const [key, field] of Object.entries(kinds.get(ref.kind)?.fields ?? {})) {
        if (ref.unbound?.includes(key) === true) continue;
        this.fields.set(key === '@' ? tail : `${tail}.${key}`, field);
      }
    }
  }

  static of(full: DriverKitIntrospection): DriverTable {
    return new DriverTable(
      new Map(Object.entries(full.kinds)),
      new Map(full.devices.map((ref) => [ref.tail, ref])),
    );
  }

  with(change: DriverKitChange): DriverTable {
    const devices = new Map(this.devices);
    for (const [tail, ref] of Object.entries<DeviceRef | null>(change.devices)) {
      if (ref === null) devices.delete(tail);
      else devices.set(tail, ref);
    }
    return new DriverTable(
      new Map([...this.kinds, ...Object.entries(change.kinds ?? {})]),
      devices,
    );
  }

  /** The bound field at `tail`. */
  field(tail: string): FieldEntry | undefined {
    return this.fields.get(tail);
  }

  /**
   * Whether a subscription to `tail` may be held: a field not forbidden, a pattern, a device or a
   * prefix above devices that covers something.
   */
  offers(tail: string): boolean {
    const field = this.fields.get(tail);
    if (field !== undefined) return !isForbidden(field);
    return tail.split('.').includes('*') || this.devices.has(tail) || this.covered(tail).length > 0;
  }

  /**
   * The tails `pattern` covers whose value a subscriber gets: not forbidden, and subscribable or
   * named by `pattern` itself (09 §7).
   */
  covered(pattern: string): string[] {
    return [...this.fields].flatMap(([tail, field]) =>
      (field.subscribe || tail === pattern) && !isForbidden(field) && covers(pattern, tail)
        ? [tail]
        : [],
    );
  }

  /** The kind of the device bound at `tail`. */
  device(tail: string): KindEntry | undefined {
    const ref = this.devices.get(tail);
    return ref === undefined ? undefined : this.kinds.get(ref.kind);
  }

  kind(name: string): KindEntry | undefined {
    return this.kinds.get(name);
  }
}
