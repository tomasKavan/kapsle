import type { Issue, Value } from '@kapsle/module-sdk';
import { z } from 'zod';

import type { ChannelContext } from './channel-context.js';
import { ruleIssue } from './rule-issue.js';
import { shapeIssues } from './shape-issues.js';

/** A mapping of keys, as a struct or a union is written. */
export const mappingSchema: z.ZodType<Readonly<Record<string, Value>>> = z.record(
  z.string(),
  z.json(),
);

/**
 * Resolves what is written at `path`, once it has the shape of `schema`.
 *
 * @returns `undefined` once an issue is reported
 */
export function resolveWritten<T, R>(
  context: ChannelContext,
  schema: z.ZodType<T>,
  written: unknown,
  path: Issue['path'],
  resolve: (parsed: T) => R,
): R | undefined {
  if (written === undefined) {
    context.issues.push(ruleIssue(path, 'hw.field', 'This key is missing'));
    return undefined;
  }
  const parsed = schema.safeParse(written, { reportInput: true });
  if (parsed.success) return resolve(parsed.data);
  const issues = shapeIssues(parsed.error);
  context.issues.push(...issues.map((each) => ({ ...each, path: [...path, ...each.path] })));
  return undefined;
}
