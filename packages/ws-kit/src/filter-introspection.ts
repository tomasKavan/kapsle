import type { Value } from '@kapsle/client';
import { isFieldEntry } from '@kapsle/module-sdk';

import { isForbidden, type DriverTable } from './driver-table.js';
import { isMembers, type Members } from './members-of-value.js';

/** The fields of one `KindEntry` a client may see, and the keys of the others. */
function cutKind(entry: Value): { readonly entry: Value; readonly hidden: readonly string[] } {
  if (!isMembers(entry) || !isMembers(entry['fields'])) return { entry: null, hidden: [] };
  const hidden: string[] = [];
  const fields = Object.entries(entry['fields']).filter(([key, field]) => {
    const seen = isFieldEntry(field) && !isForbidden(field);
    if (!seen) hidden.push(key);
    return seen;
  });
  return { entry: { ...entry, fields: Object.fromEntries(fields) }, hidden };
}

/**
 * A `$introspect` answer, full or a change, without the fields `inClients: 'forbidden'` marks
 * (29 §5). `table` knows the kinds a change does not repeat.
 */
export function filterIntrospection(body: Value, table: DriverTable): Value {
  if (!isMembers(body)) return null;
  const kinds: Members = isMembers(body['kinds']) ? body['kinds'] : {};
  const cut = new Map(Object.entries(kinds).map(([name, entry]) => [name, cutKind(entry)]));

  const hiddenOf = (name: string): readonly string[] | undefined => {
    const carried = cut.get(name);
    if (carried !== undefined) return carried.hidden;
    const fields = table.kind(name)?.fields;
    return fields === undefined
      ? undefined
      : Object.entries(fields)
          .filter(([, field]) => isForbidden(field))
          .map(([key]) => key);
  };

  /** A `DeviceRef` whose `unbound` names no hidden field. */
  const device = (ref: Value): Value => {
    if (!isMembers(ref)) return ref;
    const { unbound, ...rest } = ref;
    const hidden = typeof ref['kind'] === 'string' ? hiddenOf(ref['kind']) : undefined;
    if (!Array.isArray(unbound) || hidden === undefined) return rest;
    const left = unbound.filter((key) => typeof key === 'string' && !hidden.includes(key));
    return left.length === 0 ? rest : { ...rest, unbound: left };
  };

  const { devices } = body;
  return {
    ...body,
    ...(body['kinds'] === undefined
      ? {}
      : { kinds: Object.fromEntries([...cut].map(([name, { entry }]) => [name, entry])) }),
    ...(Array.isArray(devices)
      ? { devices: devices.map(device) }
      : isMembers(devices)
        ? {
            devices: Object.fromEntries(
              Object.entries(devices).map(([tail, ref]) => [tail, device(ref)]),
            ),
          }
        : {}),
  };
}
