import { issueMessage, type Issue } from '@kapsle/module-sdk';
import type { z } from 'zod';

/**
 * A schema's errors as issues, one per path.
 *
 * @param error from a parse with `reportInput`, which tells an absent value from a wrong one
 */
export function shapeIssues(error: z.ZodError): readonly Issue[] {
  const issues = error.issues.flatMap((found) => {
    const path = found.path.map((step) => (typeof step === 'number' ? step : String(step)));
    if (found.code === 'unrecognized_keys') {
      return found.keys.map((key) => issue([...path, key], 'unknown-field'));
    }
    return [issue(path, found.input === undefined ? 'required' : 'type')];
  });
  return [...new Map(issues.map((each) => [JSON.stringify(each.path), each])).values()];
}

function issue(path: Issue['path'], code: 'required' | 'type' | 'unknown-field'): Issue {
  return { path, code, message: issueMessage({ code }) };
}
