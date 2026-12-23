import type {
  Annotations,
  LocalizedText,
  PrimitiveFormat,
  RecordSchema,
  Semantics,
  StructSchema,
  ValueSchema,
} from '@kapsle/client';

import type { Actor } from './actor.js';
import type { Codec } from './codec.js';
import { createValueType } from './create-value-type.js';
import { membersOf } from './members-of.js';
import type { PluginRef } from './plugin-ref.js';
import { primitiveConversion } from './primitive-conversion.js';
import { toValue } from './to-value.js';
import type { UnionOf } from './union-of.js';
import type { Infer, ValueType } from './value-type.js';

type Fields = Readonly<Record<string, ValueType<unknown>>>;

/** `actor` and `plugin` have factories of their own; `sensitive` fits a string or bytes only (06 §4). */
function checkAnnotations(a: Annotations | undefined, secretAllowed: boolean): void {
  if (a?.actor !== undefined) throw new Error('`actor` is set by Values.actor() only');
  if (a?.plugin !== undefined) throw new Error('`plugin` is set by Values.plugin() only');
  if (a?.sensitive !== undefined && !secretAllowed) {
    throw new Error('`sensitive` is legal on a string or bytes member only');
  }
}

/** An array item, a record value or a union variant: none of them is a struct member. */
function checkElement({ schema }: ValueType<unknown>): void {
  if (schema.type === 'void') throw new Error('`void` is a method result only');
  if (schema.actor !== undefined) throw new Error('`actor` is a struct member only');
  if (schema.sensitive !== undefined) throw new Error('`sensitive` is a struct member only');
}

function checkMember({ schema }: ValueType<unknown>): void {
  if (schema.type === 'void') throw new Error('`void` is a method result only');
  if (schema.default !== undefined && schema.optional === true) {
    throw new Error('a member has `default` or `optional`, not both');
  }
}

function primitive<T>(format: PrimitiveFormat): (s?: Semantics) => ValueType<T> {
  return (s) => {
    checkAnnotations(s, format === 'string' || format === 'bytes');
    return createValueType({ ...s, type: 'primitive', format }, primitiveConversion[format]);
  };
}

function optional<T>(c: ValueType<T>): ValueType<T | undefined> {
  if (c.schema.type === 'void') throw new Error('`void` is a method result only');
  // Absence is the struct's business: it never asks a member to encode `undefined`.
  return createValueType({ ...c.schema, optional: true }, c.codec);
}

function structOf<T>(fields: Fields, a: Annotations | undefined): ValueType<T> {
  const members = Object.entries(fields);
  for (const [, member] of members) checkMember(member);
  const schema: StructSchema = {
    ...a,
    type: 'struct',
    fields: Object.fromEntries(members.map(([name, member]) => [name, member.schema])),
  };
  return createValueType(schema, {
    decode: (wire) => {
      const sent = membersOf(wire);
      return Object.fromEntries(
        members.flatMap(([name, { codec, schema: member }]) => {
          const omitted = member.type === 'void' ? undefined : member.default;
          // A `null` that was sent is a value, not an omission.
          const given = sent.has(name) ? sent.get(name) : omitted;
          return given === undefined ? [] : [[name, codec.decode(toValue(given))]];
        }),
      );
    },
    encode: (value) => {
      const given = membersOf(value);
      return Object.fromEntries(
        members.flatMap(([name, { codec }]) => {
          const member = given.get(name);
          return member === undefined ? [] : [[name, codec.encode(member)]];
        }),
      );
    },
  });
}

function struct<F extends Record<string, ValueType<unknown>>>(
  fields: F,
  a?: Annotations,
): ValueType<{ readonly [K in keyof F]: Infer<F[K]> }> {
  checkAnnotations(a, false);
  return structOf(fields, a);
}

function record<V>(
  values: ValueType<V>,
  s?: Semantics & { readonly keys?: NonNullable<RecordSchema['keys']> },
): ValueType<Readonly<Record<string, V>>> {
  checkAnnotations(s, false);
  checkElement(values);
  const map = <R>(value: unknown, each: (member: unknown) => R): Record<string, R> =>
    Object.fromEntries([...membersOf(value)].map(([key, member]) => [key, each(member)]));
  const element: Codec<unknown> = values.codec;
  return createValueType(
    { ...s, type: 'record', values: values.schema },
    {
      decode: (wire) => map(wire, (member) => element.decode(toValue(member))),
      encode: (value) => map(value, (member) => element.encode(member)),
    },
  );
}

function array<T>(items: ValueType<T>, s?: Semantics): ValueType<readonly T[]> {
  checkAnnotations(s, false);
  checkElement(items);
  const list = (value: unknown): readonly unknown[] => {
    if (!Array.isArray(value)) throw new Error('not an array');
    return value;
  };
  const element: Codec<unknown> = items.codec;
  return createValueType(
    { ...s, type: 'array', items: items.schema },
    {
      decode: (wire) => list(wire).map((item) => element.decode(toValue(item))),
      encode: (value) => list(value).map((item) => element.encode(item)),
    },
  );
}

function union<Tag extends string, V extends Record<string, ValueType<unknown>>>(
  tag: Tag,
  variants: V,
): ValueType<UnionOf<Tag, V>> {
  const byName = new Map<string, ValueType<unknown>>(Object.entries(variants));
  byName.forEach(checkElement);
  // The tag belongs to the union, unless the variant declares it too (as `checkValue` reads it).
  const split = (value: unknown) => {
    const members = new Map(membersOf(value));
    const name = members.get(tag);
    const variant = typeof name === 'string' ? byName.get(name) : undefined;
    if (typeof name !== 'string' || variant === undefined) throw new Error('unknown union tag');
    const { schema, codec } = variant;
    if (!(schema.type === 'struct' && Object.hasOwn(schema.fields, tag))) members.delete(tag);
    return { name, codec, rest: Object.fromEntries(members) };
  };
  const tagged = (value: unknown, name: string) => ({
    ...Object.fromEntries(membersOf(value)),
    [tag]: name,
  });
  const schemas = Object.fromEntries([...byName].map(([name, variant]) => [name, variant.schema]));
  return createValueType(
    { type: 'union', tag, variants: schemas },
    {
      decode: (wire) => {
        const { name, codec, rest } = split(wire);
        return tagged(codec.decode(toValue(rest)), name);
      },
      encode: (value) => {
        const { name, codec, rest } = split(value);
        return toValue(tagged(codec.encode(rest), name));
      },
    },
  );
}

function actor(): ValueType<Actor | undefined> {
  const string = primitive<string>('string');
  const fields = {
    realm: string(),
    id: optional(string()),
    name: optional(string()),
    level: optional(string({ enumValues: ['l1', 'l2'] })),
    via: optional(string()),
  };
  return structOf(fields, { optional: true, actor: true });
}

function plugin(kind: string, a?: Annotations): ValueType<PluginRef> {
  checkAnnotations(a, false);
  const fields = {
    use: primitive<string>('string')(),
    config: primitive('json')({ default: {} }),
  };
  return structOf(fields, { ...a, plugin: { kind } });
}

/** Every value type is composed from these, so codec and schema never drift apart (06 §3). */
export const Values: {
  readonly bool: (s?: Semantics) => ValueType<boolean>;
  readonly string: (s?: Semantics) => ValueType<string>;
  readonly bytes: (s?: Semantics) => ValueType<Uint8Array>;
  readonly int8: (s?: Semantics) => ValueType<number>;
  readonly int16: (s?: Semantics) => ValueType<number>;
  readonly int32: (s?: Semantics) => ValueType<number>;
  readonly int64: (s?: Semantics) => ValueType<bigint>;
  readonly uint8: (s?: Semantics) => ValueType<number>;
  readonly uint16: (s?: Semantics) => ValueType<number>;
  readonly uint32: (s?: Semantics) => ValueType<number>;
  readonly uint64: (s?: Semantics) => ValueType<bigint>;
  readonly float32: (s?: Semantics) => ValueType<number>;
  readonly float64: (s?: Semantics) => ValueType<number>;
  readonly timestamp: (s?: Semantics) => ValueType<Date>;
  readonly tlv8: (s?: Semantics) => ValueType<Uint8Array>;
  readonly json: (s?: Semantics) => ValueType<unknown>;
  /** A method's result only: success with no body. */
  readonly void: ValueType<void>;
  readonly text: (s?: Semantics) => ValueType<LocalizedText>;
  readonly schema: (s?: Semantics) => ValueType<ValueSchema>;
  /** An optional struct member of a method's arguments (29 §5). */
  readonly actor: () => ValueType<Actor | undefined>;
  /** `{ use, config }`: a plugin of `kind` and its config, `{}` when left out (04 §8). */
  plugin(kind: string, a?: Annotations): ValueType<PluginRef>;
  /** A struct member a caller may omit (06 §4). */
  optional<T>(c: ValueType<T>): ValueType<T | undefined>;
  struct<F extends Record<string, ValueType<unknown>>>(
    fields: F,
    a?: Annotations,
  ): ValueType<{ readonly [K in keyof F]: Infer<F[K]> }>;
  record<V>(
    values: ValueType<V>,
    s?: Semantics & { readonly keys?: NonNullable<RecordSchema['keys']> },
  ): ValueType<Readonly<Record<string, V>>>;
  array<T>(items: ValueType<T>, s?: Semantics): ValueType<readonly T[]>;
  union<Tag extends string, V extends Record<string, ValueType<unknown>>>(
    tag: Tag,
    variants: V,
  ): ValueType<UnionOf<Tag, V>>;
} = {
  bool: primitive('bool'),
  string: primitive('string'),
  bytes: primitive('bytes'),
  int8: primitive('int8'),
  int16: primitive('int16'),
  int32: primitive('int32'),
  int64: primitive('int64'),
  uint8: primitive('uint8'),
  uint16: primitive('uint16'),
  uint32: primitive('uint32'),
  uint64: primitive('uint64'),
  float32: primitive('float32'),
  float64: primitive('float64'),
  timestamp: primitive('timestamp'),
  tlv8: primitive('tlv8'),
  json: primitive('json'),
  void: createValueType({ type: 'void' }, { decode: () => undefined, encode: () => null }),
  text: primitive('text'),
  schema: primitive('schema'),
  actor,
  plugin,
  optional,
  struct,
  record,
  array,
  union,
};
