import type {
  DeviceType,
  EndpointType,
  OptionalEndpointType,
  Value,
  ValueSchema,
} from '@kapsle/module-sdk';

import type { ChannelContext } from './channel-context.js';
import { claimedKeys, reportRepeated, structFields } from './claimed-keys.js';
import type { RawFeature } from './raw-feature.js';
import { resolveNode } from './resolve-node.js';
import { resolveMethod } from './resolve-value.js';
import type { ResolvedNode } from './resolved-node.js';
import { ruleIssue } from './rule-issue.js';

// Of the feature itself (38 §3.3); every other key belongs to the `DeviceType`.
const FEATURE_KEYS: readonly string[] = ['kind', 'count', 'group', 'label', 'labels'];

type Fields = Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>;

/** Without the `polled` member of a `reading`, which is never written (12 §3). */
function writtenSchema(shape: 'reading' | 'channel', schema: ValueSchema): ValueSchema {
  if (shape !== 'reading' || schema.type !== 'struct') return schema;
  const fields = Object.entries(structFields(schema)).filter(([name]) => name !== 'polled');
  return { ...schema, fields: Object.fromEntries(fields) };
}

/** Each `DeviceType` field with the keys it takes in the feature. */
function fieldsOf(fields: Fields) {
  return Object.entries(fields).map(([name, entry]) => {
    const type = 'optional' in entry ? entry.type : entry;
    const schema = type.shape === 'method' ? undefined : writtenSchema(type.shape, type.schema);
    // The members of an `@` struct or union are written directly in the feature.
    const inline =
      name === '@' && (schema?.type === 'struct' || schema?.type === 'union') ? schema : undefined;
    const key = name === '@' ? 'value' : name;
    return {
      name,
      optional: 'optional' in entry,
      writable: type.shape === 'channel',
      schema,
      inline: inline !== undefined,
      key,
      keys: inline === undefined ? [key] : claimedKeys(inline),
    };
  });
}

/** The fields of one channel, checked against its `DeviceType` (38 §4). */
export function resolveChannel(
  context: ChannelContext,
  type: DeviceType<Fields>,
  feature: RawFeature,
  index: number,
): Readonly<Record<string, ResolvedNode>> {
  const path = ['features', index];
  const fields = fieldsOf(type.fields);
  const keys = fields.flatMap((field) => field.keys);
  if (reportRepeated(context, [...FEATURE_KEYS, ...keys], path)) return {};
  for (const key of Object.keys(feature)) {
    if (FEATURE_KEYS.includes(key) || keys.includes(key)) continue;
    context.issues.push(ruleIssue([...path, key], 'hw.field', 'The type has no such key'));
  }
  return Object.fromEntries(
    fields.flatMap(({ name, optional, writable, schema, inline, key, keys: own }) => {
      const present = own.flatMap((each): [string, Value][] => {
        const value = feature[each];
        return value === undefined ? [] : [[each, value]];
      });
      if (optional && present.length === 0) return [];
      const written = inline ? Object.fromEntries(present) : feature[key];
      const at = inline ? path : [...path, key];
      const node =
        schema === undefined
          ? resolveMethod(context, written, at)
          : resolveNode(context, schema, written, at, writable);
      return node === undefined ? [] : [[name, node]];
    }),
  );
}
