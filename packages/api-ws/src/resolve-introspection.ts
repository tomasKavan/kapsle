import type { LanguageTag, Value } from '@kapsle/module-sdk';

import { isMembers, mapMembers } from './members.js';
import { localize, resolveSchema } from './resolve-schema.js';

const SCHEMAS: readonly string[] = ['schema', 'setSchema', 'argsSchema'];

/** An `$introspect` answer, full or a change, in one language (32 §4). */
export function resolveIntrospection(payload: Value, langs: readonly LanguageTag[]): Value {
  if (!isMembers(payload)) return payload;
  const each = (value: Value, change: (member: Value) => Value): Value =>
    isMembers(value) ? mapMembers(value, change) : value;

  const field = (entry: Value): Value =>
    isMembers(entry)
      ? mapMembers(entry, (value, key) =>
          SCHEMAS.includes(key) ? resolveSchema(value, langs) : value,
        )
      : entry;
  const kind = (entry: Value): Value =>
    isMembers(entry)
      ? mapMembers(entry, (value, key) => (key === 'fields' ? each(value, field) : value))
      : entry;
  // a removed group of a change is `null` and stays so
  const group = (entry: Value): Value =>
    isMembers(entry)
      ? mapMembers(entry, (value, key) => (key === 'label' ? localize(value, langs) : value))
      : entry;

  return mapMembers(payload, (value, key) => {
    if (key === 'kinds') return each(value, kind);
    return key === 'groups' ? each(value, group) : value;
  });
}
