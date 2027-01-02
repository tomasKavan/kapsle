import { checkValue, type Issue, type RecordSchema, type ValueSchema } from '@kapsle/client';

import { isEqualValue } from '../is-equal-value.js';
import type { Draft } from './draft.js';
import { draftPart, isSelector, type DraftPart } from './draft-part.js';
import type { FieldPath } from './edit-draft.js';

/** An issue and the field that shows it. */
export interface PlacedIssue {
  /** `[]`: the form itself, also for an issue that no field can show. */
  readonly at: FieldPath;
  /** The key of a record row is wrong, not its value. */
  readonly onKey: boolean;
  readonly issue: Issue;
}

/**
 * Puts each issue on its field (06 §5), in the same order; none is lost. One inside a field, as
 * `['name', 'cs']` of a `text`, is on that field.
 */
export function placeIssues(
  schema: ValueSchema,
  draft: Draft,
  issues: readonly Issue[],
): readonly PlacedIssue[] {
  const placed: PlacedIssue[] = [];
  for (const issue of issues) {
    const { at, key } = placeOf({ schema, draft }, issue.path);
    // `checkValue` reports a key before its value, so a second issue of the same code is the value's
    const isSecond = placed.some(
      (it) => it.onKey && it.issue.code === issue.code && isEqualValue(it.at, at),
    );
    placed.push({ at, onKey: key !== undefined && !isSecond && isOfKey(key, issue), issue });
  }
  return placed;
}

/** The key of a record row, with what it is checked against. */
interface RowKey {
  readonly text: string;
  readonly limits: RecordSchema['keys'];
}

interface Place {
  readonly at: FieldPath;
  /** The path ends at a row of a record, so the issue may be about its key. */
  readonly key?: RowKey | undefined;
}

const AT_FORM: Place = { at: [] };

function placeOf(form: DraftPart, path: Issue['path']): Place {
  let part = form;
  let at: FieldPath = [];
  let key: RowKey | undefined;
  for (const member of path) {
    // inside a `text` or a `json`
    if (part.schema.type === 'primitive') return { at };
    if (isSelector(part, member)) return { at: [...at, member] };
    key = undefined;
    let step = member;
    if (part.schema.type === 'record' && part.draft.kind === 'record') {
      const text = String(member);
      step = part.draft.rows.findIndex((row) => row.key === text);
      key = { text, limits: part.schema.keys };
    }
    const next = draftPart(part, step);
    if (next === undefined) return AT_FORM;
    part = next;
    at = [...at, step];
  }
  // without a variant the selector is all there is of a union
  if (part.schema.type === 'union' && part.draft.kind === 'absent') {
    return { at: [...at, part.schema.tag] };
  }
  return { at, key };
}

function isOfKey({ text, limits }: RowKey, { code }: Issue): boolean {
  const schema: ValueSchema = { type: 'primitive', format: 'string', ...limits };
  return checkValue(schema, text, { limits: 'binding' }).some((it) => it.code === code);
}
