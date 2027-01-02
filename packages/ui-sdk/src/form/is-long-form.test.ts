import type { PrimitiveSchema, StructSchema, UnionSchema, ValueSchema } from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import { isLongForm } from './is-long-form.js';

const STRING: PrimitiveSchema = { type: 'primitive', format: 'string' };

/** A struct of `count` texts. */
const texts = (count: number): StructSchema => ({
  type: 'struct',
  fields: Object.fromEntries(
    Array.from({ length: count }, (_, i) => [`text${String(i)}`, STRING] as const),
  ),
});
const struct = (fields: StructSchema['fields']): StructSchema => ({ type: 'struct', fields });
const union = (...variants: readonly ValueSchema[]): UnionSchema => ({
  type: 'union',
  tag: 'mode',
  variants: Object.fromEntries(variants.map((it, i) => [`variant${String(i)}`, it] as const)),
});

const cases: readonly (readonly [what: string, isLong: boolean, schema: ValueSchema])[] = [
  ['nothing', false, { type: 'void' }],
  ['one value', false, STRING],
  ['5 fields', false, texts(5)],
  ['6 fields', true, texts(6)],
  // the struct itself is no field
  ['5 fields in a nested struct', false, struct({ inner: texts(5) })],
  ['a field and a nested struct of 4', false, struct({ name: STRING, inner: texts(4) })],
  ['a field and a nested struct of 5', true, struct({ name: STRING, inner: texts(5) })],
  // the selector is a field too
  ['a union whose longest variant has 4', false, union(texts(1), texts(4))],
  ['a union whose longest variant has 5', true, union(texts(5), texts(1))],
  [
    'a union whose variant of 4 declares the tag too',
    false,
    union(struct({ mode: STRING, ...texts(4).fields })),
  ],
  ['an array without `maxLength`', true, { type: 'array', items: STRING }],
  ['a record without `maxLength`', true, { type: 'record', values: STRING }],
  ['an array of at most 5', false, { type: 'array', items: STRING, maxLength: 5 }],
  ['an array of at most 6', true, { type: 'array', items: STRING, maxLength: 6 }],
  ['an array of at most 2 structs of 3', true, { type: 'array', items: texts(3), maxLength: 2 }],
  ['a record of at most 2', false, { type: 'record', values: STRING, maxLength: 2 }],
  ['a record of at most 6', true, { type: 'record', values: STRING, maxLength: 6 }],
  [
    '5 fields and the caller, whom the api fills in',
    false,
    struct({ ...texts(5).fields, actor: { ...texts(3), optional: true, actor: true } }),
  ],
];

describe('isLongForm', () => {
  it.each(cases)('[34-02-01 §6] %s: %s', (_what, isLong, schema) => {
    expect(isLongForm(schema)).toBe(isLong);
  });
});
