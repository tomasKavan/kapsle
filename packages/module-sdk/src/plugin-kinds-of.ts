import type { ValueSchema } from '@kapsle/client';

/** The kinds that the plugin refs of a schema name, at any depth (04 §8). */
export function pluginKindsOf(schema: ValueSchema): readonly string[] {
  const own = schema.type === 'void' || schema.plugin === undefined ? [] : [schema.plugin.kind];
  return [...own, ...partsOf(schema).flatMap(pluginKindsOf)];
}

function partsOf(schema: ValueSchema): readonly ValueSchema[] {
  switch (schema.type) {
    case 'array':
      return [schema.items];
    case 'record':
      return [schema.values];
    case 'struct':
      return Object.values(schema.fields);
    case 'union':
      return Object.values(schema.variants);
    case 'primitive':
    case 'void':
      return [];
  }
}
