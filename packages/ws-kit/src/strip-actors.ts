import type { Value, ValueSchema } from '@kapsle/client';

import { isMembers, type Members } from './members-of-value.js';

/** `value` without the members `schema` marks `actor`, at any depth (33 §5). */
export function stripActors(schema: ValueSchema, value: Value): Value {
  switch (schema.type) {
    case 'struct':
      return isMembers(value) ? stripStruct(schema.fields, value) : value;
    case 'array':
      return Array.isArray(value)
        ? value.map((item: Value) => stripActors(schema.items, item))
        : value;
    case 'record':
      return isMembers(value)
        ? Object.fromEntries(
            Object.entries(value).map(([key, item]) => [key, stripActors(schema.values, item)]),
          )
        : value;
    case 'union': {
      if (!isMembers(value)) return value;
      const tag = value[schema.tag];
      const variant =
        typeof tag === 'string' && Object.hasOwn(schema.variants, tag)
          ? schema.variants[tag]
          : undefined;
      return variant === undefined ? value : stripActors(variant, value);
    }
    case 'primitive':
    case 'void':
      return value;
  }
}

function stripStruct(fields: Readonly<Record<string, ValueSchema>>, value: Members): Value {
  return Object.fromEntries(
    Object.entries(value).flatMap(([name, member]): [string, Value][] => {
      const field = Object.hasOwn(fields, name) ? fields[name] : undefined;
      if (field === undefined) return [[name, member]];
      if (field.type !== 'void' && field.actor === true) return [];
      return [[name, stripActors(field, member)]];
    }),
  );
}
