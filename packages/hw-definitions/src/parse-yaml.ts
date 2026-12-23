import { parse } from 'yaml';

import type { Loaded } from './loaded.js';
import { ruleIssue } from './rule-issue.js';

/** Parses the text of a definition file; `hw.yaml` when it cannot be read as a tree. */
export function parseYaml(text: string): Loaded<unknown> {
  try {
    // `error`: throw on errors, print no warnings.
    const document: unknown = parse(text, { logLevel: 'error' });
    // Throws on an anchor that contains itself, which would overflow the stack later.
    JSON.stringify(document);
    return { ok: true, value: document };
  } catch (error) {
    return { ok: false, issues: [ruleIssue([], 'hw.yaml', `Not a YAML file: ${String(error)}`)] };
  }
}
