import type {
  Annotations,
  LocalizedText,
  RecordSchema,
  Semantics,
  ValueSchema,
} from '@kapsle/client';

import type { Actor } from './actor.js';
import type { UnionOf } from './union-of.js';
import type { Infer, ValueType } from './value-type.js';

const notImplemented = (): never => {
  throw new Error('NotImplemented');
};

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
  bool: notImplemented,
  string: notImplemented,
  bytes: notImplemented,
  int8: notImplemented,
  int16: notImplemented,
  int32: notImplemented,
  int64: notImplemented,
  uint8: notImplemented,
  uint16: notImplemented,
  uint32: notImplemented,
  uint64: notImplemented,
  float32: notImplemented,
  float64: notImplemented,
  timestamp: notImplemented,
  tlv8: notImplemented,
  json: notImplemented,
  get void(): ValueType<void> {
    return notImplemented();
  },
  text: notImplemented,
  schema: notImplemented,
  actor: notImplemented,
  optional: notImplemented,
  struct: notImplemented,
  record: notImplemented,
  array: notImplemented,
  union: notImplemented,
};
