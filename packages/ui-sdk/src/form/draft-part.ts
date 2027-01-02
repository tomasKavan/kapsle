import type { ValueSchema } from '@kapsle/client';

import type { Draft } from './draft.js';
import { variantSchema } from './variant-schema.js';

/** A field: its schema and what is in it. */
export interface DraftPart {
  readonly schema: ValueSchema;
  readonly draft: Draft;
}

/** The field one step of a `FieldPath` further; `undefined` when there is none. */
export function draftPart(part: DraftPart, step: string | number): DraftPart | undefined {
  const { schema, draft } = part;
  if (schema.type === 'struct' && draft.kind === 'struct' && Object.hasOwn(draft.fields, step)) {
    const field = schema.fields[step];
    const member = draft.fields[step];
    return field && member && { schema: field, draft: member };
  }
  if (schema.type === 'union') {
    const variant = variantPart(part);
    return variant && draftPart(variant, step);
  }
  if (typeof step !== 'number' || (draft.kind !== 'array' && draft.kind !== 'record')) {
    return undefined;
  }
  const row = draft.rows[step];
  if (row === undefined) return undefined;
  if (schema.type === 'array') return { schema: schema.items, draft: row.value };
  if (schema.type === 'record') return { schema: schema.values, draft: row.value };
  return undefined;
}

/** The picked variant of a union. */
export function variantPart({ schema, draft }: DraftPart): DraftPart | undefined {
  if (schema.type !== 'union' || draft.kind !== 'union') return undefined;
  const variant = variantSchema(schema, draft.tag);
  return variant && { schema: variant, draft: draft.variant };
}

/** Whether this step leads to the selector of a union. */
export function isSelector(part: DraftPart, step: string | number | undefined): boolean {
  if (part.schema.type !== 'union') return false;
  if (step === part.schema.tag) return true;
  const variant = variantPart(part);
  return variant !== undefined && isSelector(variant, step);
}
