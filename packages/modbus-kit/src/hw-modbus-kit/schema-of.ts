import type { ResolvedNode } from '@kapsle/hw-definitions';
import type { ValueSchema } from '@kapsle/module-sdk';

// `resolveDefinition()` builds the nodes from the schema, so a mismatch here is a bug.

type Schema<T> = Extract<ValueSchema, { readonly type: T }>;

/** `schema`, known to be of `type`. */
export function schemaOf<T extends ValueSchema['type']>(
  schema: ValueSchema | undefined,
  type: T,
): Schema<T> {
  if (!isOfType(schema, type)) throw new Error(`a ${type} schema was expected`);
  return schema;
}

function isOfType<T extends ValueSchema['type']>(
  schema: ValueSchema | undefined,
  type: T,
): schema is Schema<T> {
  return schema?.type === type;
}

/** The nodes of one variant of a union. */
export function variantNodes(
  node: Extract<ResolvedNode, { type: 'union' }>,
  variant: string,
): Readonly<Record<string, ResolvedNode>> {
  return node.variants[variant] ?? {};
}
