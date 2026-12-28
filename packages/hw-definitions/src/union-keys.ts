import type { Issue, UnionSchema, Value, ValueSchema } from '@kapsle/module-sdk';

import type { ChannelContext } from './channel-context.js';
import { claimedKeys, structFields } from './claimed-keys.js';
import { mappingSchema, resolveWritten } from './parse-written.js';
import { ruleIssue } from './rule-issue.js';

export type Mapping = Readonly<Record<string, Value>>;
/** What is written for a member, and where. */
export type Written = (name: string) => readonly [Value | undefined, Issue['path']];

/** Reports the keys that are not among the `known` ones. */
export function checkKeys(
  context: ChannelContext,
  keys: readonly string[],
  known: readonly string[],
  path: Issue['path'],
): void {
  for (const key of keys) {
    if (known.includes(key)) continue;
    context.issues.push(ruleIssue([...path, key], 'hw.field', 'The type has no such key'));
  }
}

/**
 * Reports the keys of a union's variants that are not `known`. A key the union does not have at all is
 * left to `checkKeys`.
 */
export function checkOtherVariants(
  context: ChannelContext,
  union: UnionSchema,
  mapping: Mapping,
  known: readonly string[],
  path: Issue['path'],
): void {
  const claimed = claimedKeys(union);
  const keys = Object.keys(mapping).filter((key) => claimed.includes(key));
  checkKeys(context, keys, [union.tag, ...known], path);
}

/** The members of one of a union's variants, the tag aside. */
export function membersOf(
  union: UnionSchema,
  variant: ValueSchema,
): Readonly<Record<string, ValueSchema>> {
  return Object.fromEntries(
    Object.entries(structFields(variant)).filter(([name]) => name !== union.tag),
  );
}

/** The members of the variant of that name; `undefined` for a name that is none. */
export function variantMembers(
  union: UnionSchema,
  name: string,
): Readonly<Record<string, ValueSchema>> | undefined {
  const variant = Object.hasOwn(union.variants, name) ? union.variants[name] : undefined;
  return variant && membersOf(union, variant);
}

/** Where the members of one variant are: beside the tag, or overridden under the variant's name. */
export function variantWritten(
  context: ChannelContext,
  members: readonly string[],
  mapping: Mapping,
  path: Issue['path'],
  variant: string,
): Written {
  const own = [...path, variant];
  // Spreading the `undefined` of a rejected override leaves none.
  const override: Mapping = {
    ...resolveWritten(context, mappingSchema, mapping[variant] ?? {}, own, (parsed) => parsed),
  };
  checkKeys(context, Object.keys(override), members, own);
  return (name) =>
    override[name] === undefined
      ? [mapping[name], [...path, name]]
      : [override[name], [...own, name]];
}
