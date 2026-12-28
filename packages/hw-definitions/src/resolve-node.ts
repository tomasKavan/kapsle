import type { Issue, StructSchema, UnionSchema, Value, ValueSchema } from '@kapsle/module-sdk';

import { tagSchema, valueSchema } from './address-schema.js';
import type { ChannelContext } from './channel-context.js';
import { claimedKeys, reportRepeated, structFields } from './claimed-keys.js';
import { mappingSchema, resolveWritten } from './parse-written.js';
import { resolveValue } from './resolve-value.js';
import type { ResolvedNode, ResolvedValueNode } from './resolved-node.js';
import type { ResolvedOption } from './resolved-option.js';
import { ruleIssue } from './rule-issue.js';

type Mapping = Readonly<Record<string, Value>>;
/** What is written for a member, and where. */
type Written = (name: string) => readonly [Value | undefined, Issue['path']];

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
  // Only a primitive schema has a `format`; no encoding fits the others.
  const { format } = { format: undefined, ...schema };
  return resolveWritten(context, valueSchema, written, path, (parsed) => {
    if (parsed.scale !== undefined && format === 'bool') {
      context.issues.push(ruleIssue([...path, 'scale'], 'hw.encoding', 'A bool has no scale'));
    }
    return resolveValue(context, parsed, path, { format, writable });
  });
}

/** Reports the keys of a mapping that the type does not have. */
function checkKeys(
  context: ChannelContext,
  mapping: Mapping,
  known: readonly string[],
  path: Issue['path'],
): void {
  for (const key of Object.keys(mapping)) {
    if (known.includes(key)) continue;
    context.issues.push(ruleIssue([...path, key], 'hw.field', 'The type has no such key'));
  }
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
    checkKeys(context, mapping, claimedKeys(schema), path);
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
    checkKeys(context, mapping, keys, path);
    if (followsNoRegister(mapping[schema.tag])) {
      throw new Error('NotImplemented: `fixed`, `zero` and `nonZero`');
    }
    const tagPath = [...path, schema.tag];
    const tag = resolveTag(context, schema, mapping[schema.tag], tagPath, writable);
    const variants = Object.fromEntries(
      Object.entries(schema.variants).map(([variant, members]) => [
        variant,
        resolveVariant(context, schema.tag, members, mapping, path, variant, writable),
      ]),
    );
    const node: ResolvedNode | undefined = tag && { type: 'union', ...tag, variants };
    return node;
  });
}

/** Whether the tag is written as `fixed` or as `zero` and `nonZero` (38 §4). */
function followsNoRegister(tag: Value | undefined): boolean {
  if (typeof tag !== 'object' || tag === null) return false;
  return ['fixed', 'zero', 'nonZero'].some((key) => Object.hasOwn(tag, key));
}

/** The members of one variant: those beside the tag, overridden under the variant's name. */
function resolveVariant(
  context: ChannelContext,
  tag: string,
  schema: ValueSchema,
  mapping: Mapping,
  path: Issue['path'],
  variant: string,
  writable: boolean,
): Readonly<Record<string, ResolvedNode>> {
  const members = Object.fromEntries(
    Object.entries(structFields(schema)).filter(([name]) => name !== tag),
  );
  const own = [...path, variant];
  // Spreading the `undefined` of a rejected override leaves none.
  const override: Mapping = {
    ...resolveWritten(context, mappingSchema, mapping[variant] ?? {}, own, (parsed) => parsed),
  };
  checkKeys(context, override, Object.keys(members), own);
  const at: Written = (name) =>
    override[name] === undefined
      ? [mapping[name], [...path, name]]
      : [override[name], [...own, name]];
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
