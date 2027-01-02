import type { UnionSchema, ValueSchema } from '@kapsle/client';

/** A variant as a form shows it: without the tag, which the selector has. */
export function variantSchema(union: UnionSchema, tag: string): ValueSchema | undefined {
  const variant = Object.hasOwn(union.variants, tag) ? union.variants[tag] : undefined;
  if (variant?.type !== 'struct') return variant;
  const fields = Object.entries(variant.fields).filter(([name]) => name !== union.tag);
  return { ...variant, fields: Object.fromEntries(fields) };
}
