import type { Issue, ValueSchema } from '@kapsle/client';

import { notImplemented } from '../not-implemented.js';
import type { Draft } from './draft.js';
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
  return notImplemented('placeIssues', schema, draft, issues);
}
