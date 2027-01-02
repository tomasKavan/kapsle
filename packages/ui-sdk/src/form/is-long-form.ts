import type { ValueSchema } from '@kapsle/client';

import { notImplemented } from '../not-implemented.js';

/**
 * Whether the form of `schema` can have more than 5 fields. Such a form is a slideover or a page,
 * never a modal (34-02-01 §6).
 *
 * It counts the most inputs the form can show: of a union the selector and the longest variant, of
 * an array or a record as many rows as `maxLength` allows. So the answer does not change while the
 * user edits.
 */
export function isLongForm(schema: ValueSchema): boolean {
  return notImplemented('isLongForm', schema);
}
