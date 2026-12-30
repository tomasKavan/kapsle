import type { Issue } from '@kapsle/module-sdk';

import { ruleIssue } from './rule-issue.js';

/** `hw.kind` (38 §6): the dot in the kind of one feature. */
export function checkKind(kind: string | undefined, index: number): readonly Issue[] {
  if (kind === undefined || /^[^.]+\..+$/.test(kind)) return [];
  return [ruleIssue(['features', index, 'kind'], 'hw.kind', 'A kind is <namespace>.<name>')];
}
