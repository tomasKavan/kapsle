import { checkValue, type Value, type ValueSchema } from '@kapsle/client';

import { isEqualValue } from '../is-equal-value.js';
import type { Draft } from './draft.js';
import { placeIssues, type PlacedIssue } from './place-issues.js';
import { readDraft, type RepeatedRow } from './read-draft.js';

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
  const { value, unread, repeated } = readDraft({ schema, draft });
  const checked = placeIssues(schema, draft, checkValue(schema, value, { limits }));
  const issues = [
    ...unread,
    // the `null` in place of a field that was not read says nothing about it
    ...checked.filter(({ at, onKey }) => onKey || !unread.some((it) => isEqualValue(it.at, at))),
    ...repeated.flatMap((row) => checkRepeated(row, limits)),
  ];
  return issues.length === 0 ? { ok: true, value } : { ok: false, issues };
}

const REPEATED = { en: 'This key is already used' };

function checkRepeated({ at, part }: RepeatedRow, limits: FormLimits): readonly PlacedIssue[] {
  const checked = checkDraft(part.schema, part.draft, limits);
  return [
    {
      at,
      onKey: true,
      issue: { path: at, code: 'rule', rule: 'duplicate-key', message: REPEATED },
    },
    ...(checked.ok ? [] : checked.issues.map((it) => ({ ...it, at: [...at, ...it.at] }))),
  ];
}
