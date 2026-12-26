import type {
  DeviceRef,
  DriverKitIntrospection,
  FieldEntry,
  ValueSchema,
} from '@kapsle/module-sdk';

/** The fields by key of the device at a tail. */
type Device = Readonly<Record<string, FieldEntry>>;

export interface EndpointSchemas {
  /** The schema of the value at `tail`: of a reading or channel, or a method's result. */
  at(introspection: DriverKitIntrospection, tail: string): ValueSchema | undefined;
  /** The schema of the field `key` in a `returnFields` answer of the device at `tail`. */
  of(introspection: DriverKitIntrospection, tail: string, key: string): ValueSchema | undefined;
}

const own = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

export function endpointSchemas(): EndpointSchemas {
  // indexed once per table: every event looks its schema up
  const indexes = new WeakMap<DriverKitIntrospection, ReadonlyMap<string, DeviceRef>>();

  const deviceAt = (introspection: DriverKitIntrospection, tail: string): Device | undefined => {
    let index = indexes.get(introspection);
    if (index === undefined) {
      index = new Map(introspection.devices.map((ref) => [ref.tail, ref]));
      indexes.set(introspection, index);
    }
    const ref = index.get(tail);
    return ref === undefined ? undefined : own(introspection.kinds, ref.kind)?.fields;
  };

  const of = (
    introspection: DriverKitIntrospection,
    tail: string,
    key: string,
  ): ValueSchema | undefined => {
    const fields = deviceAt(introspection, tail);
    return fields === undefined ? undefined : own(fields, key)?.schema;
  };

  return {
    of,
    // `'@'` is the device's own tail, every other field is `<tail>.<key>` (09 §3.4)
    at: (introspection, tail) => {
      const dot = tail.lastIndexOf('.');
      return (
        of(introspection, tail, '@') ??
        (dot < 0 ? undefined : of(introspection, tail.slice(0, dot), tail.slice(dot + 1)))
      );
    },
  };
}
