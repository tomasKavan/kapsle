import type { Issue } from '@kapsle/module-sdk';

/** An issue of one of `main`'s own rules. */
export function ruleIssue(path: Issue['path'], rule: string, message: string): Issue {
  return { path, code: 'rule', rule, message: { en: message } };
}
