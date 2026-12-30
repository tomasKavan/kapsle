import type { ResolvedNode, ResolvedValueNode } from '@kapsle/hw-definitions';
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
  node: Extract<ResolvedNode, { type: 'union' | 'derived' }>,
  variant: string,
): Readonly<Record<string, ResolvedNode>> {
  return node.variants[variant] ?? {};
}

/** The one value of a variant of a derived mode; that of `nonZero` decides the mode (38 §4). */
export function derivedValue(
  node: Extract<ResolvedNode, { type: 'derived' }>,
  variant: string,
): ResolvedValueNode {
  const [value] = Object.values(node.variants[variant] ?? {});
  if (value === undefined) throw new Error(`no value in the variant "${variant}"`);
  return value;
}
