import type { Issue, PluginRegistry, Value, ValueSchema } from '@kapsle/module-sdk';

import { loadPlugin } from './check-plugin.js';
import { isMapping, type Mapping } from './mapping.js';
import { isSecretRef } from './secret-ref.js';

/** What to do with the two kinds of value that 03 §4 treats apart. */
export interface DescribedVisitor {
  /** The value of a `sensitive` member, a ref or not. */
  readonly secret: (value: Value, path: Issue['path']) => Value;
  /** A value no schema describes, or of another shape than its schema. A ref never gets here. */
  readonly undescribed: (value: Value) => Value;
  /** Told of each nested plugin the walk meets, also one that does not resolve. */
  readonly plugin?: (kind: string, id: string) => void;
}

interface Walk {
  readonly registry: PluginRegistry;
  readonly visitor: DescribedVisitor;
}

/**
 * A copy of `value` with what `visitor` returns in place of each sensitive and each undescribed
 * value, nested `Values.plugin` included (04 §8). No default is filled in.
 */
export function mapDescribed(
  schema: ValueSchema,
  value: Value,
  path: Issue['path'],
  registry: PluginRegistry,
  visitor: DescribedVisitor,
): Promise<Value> {
  return map(schema, value, path, { registry, visitor });
}

/** `value` as a whole is undescribed. */
export function mapUndescribed(value: Value, visitor: DescribedVisitor): Value {
  return isSecretRef(value) ? value : visitor.undescribed(value);
}

async function map(
  schema: ValueSchema,
  value: Value,
  path: Issue['path'],
  walk: Walk,
): Promise<Value> {
  if (schema.type !== 'void' && schema.sensitive === true) return walk.visitor.secret(value, path);
  if (isSecretRef(value)) return value;
  const whole = (): Value => mapUndescribed(value, walk.visitor);
  switch (schema.type) {
    case 'void':
      return value;
    case 'primitive': {
      const structured = ['json', 'text', 'schema'].includes(schema.format);
      return structured || (!isMapping(value) && !Array.isArray(value)) ? value : whole();
    }
    case 'array': {
      if (!Array.isArray(value)) return whole();
      const items: readonly Value[] = value;
      const mapped: Value[] = [];
      for (const [index, item] of items.entries()) {
        mapped.push(await map(schema.items, item, [...path, index], walk));
      }
      return mapped;
    }
    case 'record':
      if (!isMapping(value)) return whole();
      return mapMembers(value, (key, member) => map(schema.values, member, [...path, key], walk));
    case 'struct':
      if (!isMapping(value)) return whole();
      if (schema.plugin !== undefined) return mapPluginRef(schema.plugin.kind, value, path, walk);
      return mapMembers(value, async (name, member) => {
        const field = Object.hasOwn(schema.fields, name) ? schema.fields[name] : undefined;
        return field === undefined
          ? mapUndescribed(member, walk.visitor)
          : map(field, member, [...path, name], walk);
      });
    case 'union':
      return isMapping(value) ? mapUnion(schema, value, path, walk) : whole();
  }
}

async function mapMembers(
  value: Mapping,
  each: (name: string, member: Value) => Promise<Value>,
): Promise<Mapping> {
  const members: [string, Value][] = [];
  for (const [name, member] of Object.entries(value)) {
    members.push([name, await each(name, member)]);
  }
  return Object.fromEntries(members);
}

async function mapUnion(
  schema: Extract<ValueSchema, { type: 'union' }>,
  value: Mapping,
  path: Issue['path'],
  walk: Walk,
): Promise<Value> {
  const tag = value[schema.tag];
  const variant =
    typeof tag === 'string' && Object.hasOwn(schema.variants, tag)
      ? schema.variants[tag]
      : undefined;
  if (variant !== undefined) {
    // the tag belongs to the union, unless the variant declares it too (as `checkValue` reads it)
    const declared = variant.type === 'struct' && Object.hasOwn(variant.fields, schema.tag);
    const rest = Object.fromEntries(
      Object.entries(value).filter(([name]) => declared || name !== schema.tag),
    );
    const mapped = await map(variant, rest, path, walk);
    return isMapping(mapped) && !isSecretRef(mapped) ? { ...value, ...mapped } : mapped;
  }
  return mapMembers(value, async (name, member) => {
    if (name === schema.tag && !isMapping(member) && !Array.isArray(member)) return member;
    const fields = Object.values(schema.variants).flatMap((other) => {
      const field =
        other.type === 'struct' && Object.hasOwn(other.fields, name)
          ? other.fields[name]
          : undefined;
      return field === undefined ? [] : [field];
    });
    if (fields.length === 0) return mapUndescribed(member, walk.visitor);
    // every variant that has the member gets its say: it is sensitive if one of them says so
    let mapped = member;
    for (const field of fields) mapped = await map(field, mapped, [...path, name], walk);
    return mapped;
  });
}

async function mapPluginRef(
  kind: string,
  ref: Mapping,
  path: Issue['path'],
  walk: Walk,
): Promise<Value> {
  const { use } = ref;
  if (typeof use === 'string') walk.visitor.plugin?.(kind, use);
  const loaded =
    typeof use === 'string' ? await loadPlugin(walk.registry, kind, use, path) : undefined;
  return mapMembers(ref, async (name, member) => {
    if (name === 'use' && typeof member === 'string') return member;
    if (name === 'config' && loaded?.ok === true) {
      return map(loaded.plugin.config.schema, member, [...path, name], walk);
    }
    return mapUndescribed(member, walk.visitor);
  });
}
