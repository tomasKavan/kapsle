import type { ValueSchema } from '@kapsle/client';

import { isActor } from './is-actor.js';
import { variantSchema } from './variant-schema.js';

/**
 * Whether the form of `schema` can have more than 5 fields. Such a form is a slideover or a page,
 * never a modal (34-02-01 §6).
 *
 * It counts the most inputs the form can show: of a union the selector and the longest variant, of
 * an array or a record as many rows as `maxLength` allows. So the answer does not change while the
 * user edits.
 */
export function isLongForm(schema: ValueSchema): boolean {
  return inputsOf(schema) > MAX_SHORT;
}

// 34-02-01 §6
const MAX_SHORT = 5;

function inputsOf(schema: ValueSchema): number {
  switch (schema.type) {
    case 'void':
      return 0;
    case 'primitive':
      return 1;
    case 'array':
      return inputsOfRows(schema.maxLength, inputsOf(schema.items));
    case 'record':
      return inputsOfRows(schema.maxLength, 1 + inputsOf(schema.values));
    case 'struct':
      return Object.values(schema.fields)
        .filter((field) => !isActor(field))
        .reduce((sum, field) => sum + inputsOf(field), 0);
    case 'union': {
      const variants = Object.keys(schema.variants).map((tag) => variantSchema(schema, tag));
      return 1 + Math.max(0, ...variants.map((it) => (it === undefined ? 0 : inputsOf(it))));
    }
  }
}

function inputsOfRows(maxLength: number | undefined, perRow: number): number {
  if (maxLength === undefined) return Infinity;
  // `0 * Infinity` is no number
  return maxLength === 0 ? 0 : maxLength * perRow;
}
