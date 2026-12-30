import type { Issue } from '@kapsle/module-sdk';

import type { DefinitionId } from './definition-id.js';
import { ruleIssue } from './rule-issue.js';

/** `hw.id` (38 §6): what the file says it is, against the id it was asked by. */
export function checkId(
  asked: DefinitionId,
  id: string | undefined,
  transport: string | undefined,
): readonly Issue[] {
  const issues: Issue[] = [];
  if (id !== undefined && id !== asked.id) {
    issues.push(ruleIssue(['id'], 'hw.id', `The id must be "${asked.id}"`));
  }
  if (transport !== undefined && transport !== asked.transport) {
    issues.push(ruleIssue(['transport'], 'hw.id', `The transport must be "${asked.transport}"`));
  }
  return issues;
}
