import type { Value, ValueSchema } from '@kapsle/client';

import { notImplemented } from '../not-implemented.js';
import type { Draft } from './draft.js';

/**
 * Where a field is in a draft: names of members, and the index of a row of an array or a record.
 * The members of a variant are at the union itself, its selector at the name of the tag.
 *
 * ```ts
 * []                        // the form itself
 * ['transport', 'port']
 * ['devices', 0, 'unit']
 * ['rates', 1]              // the second row of a record, whatever its key
 * ```
 */
export type FieldPath = readonly (string | number)[];

/** One act of the user on one field. */
export type DraftEdit =
  /** An empty text makes the field `absent`, but for a string that is not optional: that is `''`. */
  | { readonly kind: 'type'; readonly text: string }
  /** A checkbox, a switch, a select or a ref. On the selector of a union it picks the variant. */
  | { readonly kind: 'pick'; readonly value: Value }
  /** Removes an optional member. */
  | { readonly kind: 'clear' }
  /** Opens an optional struct that is absent, with its defaults. */
  | { readonly kind: 'open' }
  /** At the array or the record, as the other edits of a row. It opens an absent one. */
  | { readonly kind: 'add-row' }
  | { readonly kind: 'remove-row'; readonly row: number }
  /** `to`: the index of the row afterwards. */
  | { readonly kind: 'move-row'; readonly row: number; readonly to: number }
  | { readonly kind: 'rename-row'; readonly row: number; readonly key: string };

/**
 * The draft after an edit; the given one stays as it is.
 *
 * @throws when there is no such field, or it cannot take this edit
 */
export function editDraft(
  schema: ValueSchema,
  draft: Draft,
  at: FieldPath,
  edit: DraftEdit,
): Draft {
  return notImplemented('editDraft', schema, draft, at, edit);
}
