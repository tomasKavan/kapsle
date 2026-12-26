import type { LanguageTag, Value, ValueSchema } from '@kapsle/module-sdk';

import { isMembers, mapMembers } from './members.js';
import { localize, resolveSchema } from './resolve-schema.js';

/** The entry of `key`, never one `Object.prototype` has. */
const own = <T>(record: Readonly<Record<string, T>>, key: string): T | undefined =>
  Object.hasOwn(record, key) ? record[key] : undefined;

/** `value` with what `schema` marks as `text` or `schema` in one language (32 §4). */
export function resolveValue(
  schema: ValueSchema,
  value: Value,
  langs: readonly LanguageTag[],
): Value {
  const nested = (inner: ValueSchema | undefined, member: Value): Value =>
    inner === undefined ? member : resolveValue(inner, member, langs);
  switch (schema.type) {
    case 'primitive':
      if (schema.format === 'text') return localize(value, langs);
      return schema.format === 'schema' ? resolveSchema(value, langs) : value;
    case 'array':
      return Array.isArray(value) ? value.map((item: Value) => nested(schema.items, item)) : value;
    case 'record':
      return isMembers(value)
        ? mapMembers(value, (member) => nested(schema.values, member))
        : value;
    case 'struct':
      return isMembers(value)
        ? mapMembers(value, (member, key) => nested(own(schema.fields, key), member))
        : value;
    case 'union': {
      if (!isMembers(value)) return value;
      const tag = value[schema.tag];
      return nested(typeof tag === 'string' ? own(schema.variants, tag) : undefined, value);
    }
    case 'void':
      return value;
  }
}
