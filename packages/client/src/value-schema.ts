import type { LocalizedText } from './localized-text.js';
import type { Value } from './value.js';

/** The leaf formats of 06 §2. */
export type PrimitiveFormat =
  | 'bool'
  | 'string'
  | 'bytes'
  | 'int8'
  | 'int16'
  | 'int32'
  | 'int64'
  | 'uint8'
  | 'uint16'
  | 'uint32'
  | 'uint64'
  | 'float32'
  | 'float64'
  | 'timestamp' // uint32 epoch seconds on the wire
  | 'tlv8'
  | 'json'
  | 'text' // a LocalizedText value
  | 'schema'; // a ValueSchema value

/** What a human form needs (06 §4). Never changes what is valid. */
export interface Annotations {
  readonly label?: LocalizedText;
  readonly hint?: LocalizedText;
  /** Longer help, Markdown. */
  readonly helpMd?: LocalizedText;
  /** A struct member a caller may omit; decode fills it in. */
  readonly default?: Value;
  /** A struct member a caller may omit; decode leaves it absent. */
  readonly optional?: boolean;
  /** The caller, filled by the api (29 §5). */
  readonly actor?: true;
  /** Never read back: a password, a token. */
  readonly sensitive?: true;
  /** A plugin ref `{ use, config }` of one nestable kind (04 §8). */
  readonly plugin?: { readonly kind: string };
}

/** How to render a value and, where limits are binding (06 §5.1), what it may hold. */
export interface Semantics extends Annotations {
  /** Descriptive only, never enforced. */
  readonly unit?: string;
  readonly min?: number;
  readonly max?: number;
  readonly step?: number;
  /** String length, decoded bytes, array length or record entries. */
  readonly maxLength?: number;
  readonly enumValues?: readonly (string | number)[];
  /** ECMAScript regex source, matched against the whole string. */
  readonly pattern?: string;
  /** Engineering value = raw wire number * scaler; omitted means 1. */
  readonly scaler?: number;
  /** One per `enumValues` entry. */
  readonly enumLabels?: Readonly<Record<string, LocalizedText>>;
  /** The value is an object's id (09 §3.13). */
  readonly ref?: { readonly type: string; readonly filter?: Value };
}

/** A single leaf value. */
export interface PrimitiveSchema extends Semantics {
  readonly type: 'primitive';
  readonly format: PrimitiveFormat;
}

/** Ordered items of one type. */
export interface ArraySchema extends Semantics {
  readonly type: 'array';
  readonly items: ValueSchema;
}

/** A map: keys chosen by the user, values of one type. */
export interface RecordSchema extends Semantics {
  readonly type: 'record';
  readonly values: ValueSchema;
  readonly keys?: { readonly pattern?: string; readonly maxLength?: number };
}

/** Keys fixed by the author, each with its own type. */
export interface StructSchema extends Annotations {
  readonly type: 'struct';
  readonly fields: Readonly<Record<string, ValueSchema>>;
}

/** One of several variants, told apart by the member named `tag`. */
export interface UnionSchema extends Annotations {
  readonly type: 'union';
  readonly tag: string;
  readonly variants: Readonly<Record<string, ValueSchema>>;
}

/** A method's result only: success with no body. */
export interface VoidSchema {
  readonly type: 'void';
}

/** Describes a value as data: in introspection, in a form, in a browser (06 §2). */
export type ValueSchema =
  PrimitiveSchema | ArraySchema | RecordSchema | StructSchema | UnionSchema | VoidSchema;
