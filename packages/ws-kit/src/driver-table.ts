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
  private readonly kinds: ReadonlyMap<string, KindEntry>;
  private readonly devices: ReadonlyMap<string, DeviceRef>;
  /** By tail: `'@'` is the device's own tail (09 §3.4). */
  private readonly fields = new Map<string, FieldEntry>();

  /** @param full - the driver's introspection, with every change merged in */
  private constructor(readonly full: DriverKitIntrospection) {
    this.kinds = new Map(Object.entries(full.kinds));
    this.devices = new Map(full.devices.map((ref) => [ref.tail, ref]));
    for (const [tail, ref] of this.devices) {
      for (const [key, field] of Object.entries(this.kinds.get(ref.kind)?.fields ?? {})) {
        if (ref.unbound?.includes(key) === true) continue;
        this.fields.set(key === '@' ? tail : `${tail}.${key}`, field);
      }
    }
  }

  static of(full: DriverKitIntrospection): DriverTable {
    return new DriverTable(full);
  }

  with(change: DriverKitChange): DriverTable {
    const devices = new Map<string, DeviceRef>(this.devices);
    for (const [tail, ref] of Object.entries<DeviceRef | null>(change.devices)) {
      if (ref === null) devices.delete(tail);
      else devices.set(tail, ref);
    }
    const groups = new Map(Object.entries(this.full.groups ?? {}));
    for (const [id, group] of Object.entries(change.groups ?? {})) {
      if (group === null) groups.delete(id);
      else groups.set(id, group);
    }
    return new DriverTable({
      ...this.full,
      generation: change.to,
      kinds: { ...this.full.kinds, ...change.kinds },
      devices: [...devices.values()],
      ...(groups.size === 0 && this.full.groups === undefined
        ? {}
        : { groups: Object.fromEntries(groups) }),
    });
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
   * The tails `pattern` covers whose value a subscriber gets: subscribable or named by `pattern`
   * itself (09 §7).
   *
   * @param withForbidden - also those clients never reach, for a private link (33 §7)
   */
  covered(pattern: string, withForbidden = false): string[] {
    return [...this.fields].flatMap(([tail, field]) =>
      (field.subscribe || tail === pattern) &&
      (withForbidden || !isForbidden(field)) &&
      covers(pattern, tail)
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
