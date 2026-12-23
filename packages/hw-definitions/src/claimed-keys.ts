import type { Issue, ValueSchema } from '@kapsle/module-sdk';

import type { ChannelContext } from './channel-context.js';
import { ruleIssue } from './rule-issue.js';

/** The members of a struct; none for any other schema. */
export function structFields(schema: ValueSchema): Readonly<Record<string, ValueSchema>> {
  // Only a struct schema has `fields` of its own to replace the empty ones.
  return { fields: {}, ...schema }.fields;
}

/**
 * The keys a struct or a union takes in the mapping it is written in (38 §4). A key listed twice has
 * two meanings.
 */
export function claimedKeys(schema: ValueSchema): readonly string[] {
  if (schema.type !== 'union') return Object.keys(structFields(schema));
  const members = Object.values(schema.variants).flatMap((variant) =>
    Object.keys(structFields(variant)).filter((name) => name !== schema.tag),
  );
  return [schema.tag, ...new Set(members), ...Object.keys(schema.variants)];
}

/** Reports the keys listed more than once; true when there are any. */
export function reportRepeated(
  context: ChannelContext,
  keys: readonly string[],
  path: Issue['path'],
): boolean {
  const repeated = keys.filter((key, index) => keys.indexOf(key) !== index);
  if (repeated.length === 0) return false;
  const message = `"${repeated.join('", "')}" has two meanings`;
  context.issues.push(ruleIssue(path, 'hw.field', message));
  return true;
}
