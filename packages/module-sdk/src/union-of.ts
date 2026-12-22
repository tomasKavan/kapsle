import type { Infer, ValueType } from './value-type.js';

/** The decoded value of a union: a variant's value with its name under `Tag` (06 §3). */
export type UnionOf<Tag extends string, V extends Record<string, ValueType<unknown>>> = {
  [K in keyof V & string]: Readonly<Record<Tag, K>> & Infer<V[K]>;
}[keyof V & string];
