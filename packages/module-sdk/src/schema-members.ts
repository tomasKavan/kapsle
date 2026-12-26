import type { Value, ValueSchema } from '@kapsle/client';

/** One member of a value, with the schema that describes it. */
export type SchemaMember = readonly [key: string | number, schema: ValueSchema, value: Value];

function isMapping(value: Value): value is Readonly<Record<string, Value>> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) return false;
  const prototype: unknown = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}

/**
 * The members of `value` that `schema` describes, a struct's defaults included. A value whose
 * shape does not fit has none: that is `checkValue`'s issue.
 */
export function schemaMembers(schema: ValueSchema, value: Value): readonly SchemaMember[] {
  switch (schema.type) {
    case 'primitive':
    case 'void':
      return [];
    case 'array':
      return Array.isArray(value)
        ? value.map((item: Value, index): SchemaMember => [index, schema.items, item])
        : [];
    case 'record':
      return isMapping(value)
        ? Object.entries(value).map(([key, member]): SchemaMember => [key, schema.values, member])
        : [];
    case 'struct':
      if (!isMapping(value)) return [];
      return Object.entries(schema.fields).flatMap(([name, field]): SchemaMember[] => {
        const sent = Object.hasOwn(value, name) ? value[name] : undefined;
        // a default is decoded like a sent value, so what is in it counts too
        const fallback = field.type === 'void' ? undefined : field.default;
        const member = sent === undefined ? fallback : sent;
        return member === undefined ? [] : [[name, field, member]];
      });
    case 'union': {
      if (!isMapping(value)) return [];
      const tag = value[schema.tag];
      const variant =
        typeof tag === 'string' && Object.hasOwn(schema.variants, tag)
          ? schema.variants[tag]
          : undefined;
      // the variant's members sit beside the tag, at the union's own path
      return variant === undefined ? [] : schemaMembers(variant, value);
    }
  }
}
