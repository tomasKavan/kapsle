import type { Issue } from '@kapsle/module-sdk';

/** The issue of a load check (38 §6). */
export function ruleIssue(path: Issue['path'], rule: string, message: string): Issue {
  return { path, code: 'rule', rule, message };
}
