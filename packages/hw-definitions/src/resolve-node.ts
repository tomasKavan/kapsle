import type { Issue, StructSchema, UnionSchema, Value, ValueSchema } from '@kapsle/module-sdk';

import { fixedTagSchema, tagSchema } from './address-schema.js';
import type { ChannelContext } from './channel-context.js';
import { claimedKeys, reportRepeated } from './claimed-keys.js';
import { mappingSchema, resolveWritten } from './parse-written.js';
import { resolveDerived } from './resolve-derived.js';
import { resolvePrimitive, resolveValue } from './resolve-value.js';
import type { ResolvedNode, ResolvedValueNode } from './resolved-node.js';
import type { ResolvedOption } from './resolved-option.js';
import { ruleIssue } from './rule-issue.js';
import {
  checkKeys,
  checkOtherVariants,
  membersOf,
  variantMembers,
  variantWritten,
  type Mapping,
  type Written,
} from './union-keys.js';

/** The node of a field or member, or `undefined` once an issue is reported (38 §4). */
export function resolveNode(
  context: ChannelContext,
  schema: ValueSchema,
  written: Value | undefined,
  path: Issue['path'],
  writable: boolean,
): ResolvedNode | undefined {
  if (schema.type === 'array') {
    context.issues.push(ruleIssue(path, 'hw.field', 'An array cannot be written in a definition'));
    return undefined;
  }
  if (schema.type === 'struct') return resolveStruct(context, schema, written, path, writable);
  if (schema.type === 'union') return resolveUnion(context, schema, written, path, writable);
  return resolvePrimitive(context, schema, written, path, writable);
}

function resolveMembers(
  context: ChannelContext,
  members: Readonly<Record<string, ValueSchema>>,
  written: Written,
  writable: boolean,
): Readonly<Record<string, ResolvedNode>> {
  return Object.fromEntries(
    Object.entries(members).flatMap(([name, schema]) => {
      const node = resolveNode(context, schema, ...written(name), writable);
      return node === undefined ? [] : [[name, node]];
    }),
  );
}

function resolveStruct(
  context: ChannelContext,
  schema: StructSchema,
  written: Value | undefined,
  path: Issue['path'],
  writable: boolean,
): ResolvedNode | undefined {
  return resolveWritten(context, mappingSchema, written, path, (mapping): ResolvedNode => {
    checkKeys(context, Object.keys(mapping), claimedKeys(schema), path);
    const at: Written = (name) => [mapping[name], [...path, name]];
    return { type: 'struct', members: resolveMembers(context, schema.fields, at, writable) };
  });
}

function resolveUnion(
  context: ChannelContext,
  schema: UnionSchema,
  written: Value | undefined,
  path: Issue['path'],
  writable: boolean,
): ResolvedNode | undefined {
  return resolveWritten(context, mappingSchema, written, path, (mapping) => {
    const keys = claimedKeys(schema);
    reportRepeated(context, keys, path);
    checkKeys(context, Object.keys(mapping), keys, path);
    const tag = mapping[schema.tag];
    if (hasKey(tag, 'fixed')) return resolveFixed(context, schema, mapping, path, writable);
    if (hasKey(tag, 'zero') || hasKey(tag, 'nonZero')) {
      return resolveDerived(context, schema, mapping, path, writable);
    }
    return resolveTagged(context, schema, mapping, path, writable);
  });
}

function hasKey(written: Value | undefined, key: string): boolean {
  return typeof written === 'object' && written !== null && Object.hasOwn(written, key);
}

/** A union with a tag register: every variant is there. */
function resolveTagged(
  context: ChannelContext,
  schema: UnionSchema,
  mapping: Mapping,
  path: Issue['path'],
  writable: boolean,
): ResolvedNode | undefined {
  const tagPath = [...path, schema.tag];
  const tag = resolveTag(context, schema, mapping[schema.tag], tagPath, writable);
  const variants = Object.fromEntries(
    Object.entries(schema.variants).map(([variant, each]) => {
      const members = membersOf(schema, each);
      return [variant, resolveVariant(context, members, mapping, path, variant, writable)];
    }),
  );
  return tag && { type: 'union', ...tag, variants };
}

/** A union without a tag register: only the variant `fixed` names is there. */
function resolveFixed(
  context: ChannelContext,
  schema: UnionSchema,
  mapping: Mapping,
  path: Issue['path'],
  writable: boolean,
): ResolvedNode | undefined {
  const tagPath = [...path, schema.tag];
  return resolveWritten(context, fixedTagSchema, mapping[schema.tag], tagPath, ({ fixed }) => {
    const members = variantMembers(schema, fixed);
    if (members === undefined) {
      const at = [...tagPath, 'fixed'];
      context.issues.push(ruleIssue(at, 'hw.field', `No variant "${fixed}"`));
      return undefined;
    }
    checkOtherVariants(context, schema, mapping, [fixed, ...Object.keys(members)], path);
    return {
      type: 'fixed',
      variant: fixed,
      members: resolveVariant(context, members, mapping, path, fixed, writable),
    };
  });
}

function resolveVariant(
  context: ChannelContext,
  members: Readonly<Record<string, ValueSchema>>,
  mapping: Mapping,
  path: Issue['path'],
  variant: string,
  writable: boolean,
): Readonly<Record<string, ResolvedNode>> {
  const at = variantWritten(context, Object.keys(members), mapping, path, variant);
  return resolveMembers(context, members, at, writable);
}

/** The tag and the options this channel has. */
function resolveTag(
  context: ChannelContext,
  schema: UnionSchema,
  written: Value | undefined,
  path: Issue['path'],
  writable: boolean,
): { readonly tag: ResolvedValueNode; readonly options: readonly ResolvedOption[] } | undefined {
  return resolveWritten(context, tagSchema, written, path, ({ options, ...addresses }) => {
    const own = options.flatMap(({ channels, ...option }, index): ResolvedOption[] => {
      if (!Object.hasOwn(schema.variants, option.variant)) {
        const at = [...path, 'options', index, 'variant'];
        context.issues.push(ruleIssue(at, 'hw.field', `No variant "${option.variant}"`));
      }
      return (channels?.includes(context.channel + 1) ?? true) ? [option] : [];
    });
    // A code is a number: any number encoding holds it, as for a scaled value.
    const code = { ...addresses, scale: 1 };
    const tag = resolveValue(context, code, path, { format: 'uint16', writable });
    return tag && { tag, options: own };
  });
}
