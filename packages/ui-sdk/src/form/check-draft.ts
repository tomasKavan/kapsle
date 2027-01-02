import type { Value, ValueSchema } from '@kapsle/client';

import { notImplemented } from '../not-implemented.js';
import type { Draft } from './draft.js';
import type { PlacedIssue } from './place-issues.js';

/** Which limits are checked: `binding` for config, `advisory` for a SET or a CALL (06 §5.1). */
export type FormLimits = 'advisory' | 'binding';

/** A value that passes `checkValue`, or every issue at once. */
export type CheckedDraft =
  | { readonly ok: true; readonly value: Value }
  | { readonly ok: false; readonly issues: readonly PlacedIssue[] };

/**
 * Reads the value out of a draft and checks it. Besides the issues of `checkValue`:
 * - a text that is no JSON has the code `type`;
 * - a key that is there twice has the code `rule` with the rule `duplicate-key`, on each such row
 *   but the first.
 */
export function checkDraft(schema: ValueSchema, draft: Draft, limits: FormLimits): CheckedDraft {
  return notImplemented('checkDraft', schema, draft, limits);
}
