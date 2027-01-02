import type { StructSchema, UnionSchema, Value, ValueSchema } from '@kapsle/client';

import { isActor } from './is-actor.js';
import { isValueArray, isValueObject } from './value-shape.js';
import { variantSchema } from './variant-schema.js';

/**
 * What a form holds while the user edits it. Unlike a `Value` it has room for what is not valid yet:
 * a number half typed, a record with one key twice. It is never changed in place.
 */
export type Draft =
  /** Nothing entered: an optional member left out, or a required one not filled in yet. */
  | { readonly kind: 'absent' }
  /** A whole value: given, picked, or a default. Left alone it is sent back as it was. */
  | { readonly kind: 'value'; readonly value: Value }
  /**
   * As the user typed it; the schema says how to read it. `isJson`: it is read as JSON, for a
   * `json`, a `schema`, and a `text` that had several languages.
   */
  | { readonly kind: 'typed'; readonly text: string; readonly isJson: boolean }
  | StructDraft
  | UnionDraft
  | { readonly kind: 'array'; readonly rows: readonly DraftRow[] }
  | { readonly kind: 'record'; readonly rows: readonly DraftEntry[] };

/** The members of a struct. */
export interface StructDraft {
  readonly kind: 'struct';
  /** One per input. */
  readonly fields: Readonly<Record<string, Draft>>;
  /** Members of the given value that the schema does not know. They are kept in the value. */
  readonly unknown: Readonly<Record<string, Value>>;
}

/** The picked variant of a union. Before a pick the union is `absent`. */
export interface UnionDraft {
  readonly kind: 'union';
  readonly tag: string;
  /** Without the tag. */
  readonly variant: Draft;
}

/** One item of an array. */
export interface DraftRow {
  /** Stays with the row when it moves. */
  readonly id: number;
  readonly value: Draft;
}

/** One entry of a record. */
export interface DraftEntry extends DraftRow {
  readonly key: string;
}

/**
 * The draft a form starts with.
 *
 * @param value left out: the defaults of the schema, `false` for a plain bool, else nothing. A part
 *   without the shape of its schema, such as a text for a struct, counts as left out.
 */
export function draftOf(schema: ValueSchema, value?: Value): Draft {
  return (value === undefined ? undefined : givenDraft(schema, value)) ?? emptyDraft(schema);
}

type Members = Readonly<Record<string, Value>>;

/** @returns `undefined` when the value has not the shape of its schema */
function givenDraft(schema: ValueSchema, value: Value): Draft | undefined {
  if (schema.type === 'void') return undefined;
  if (schema.type === 'primitive') return { kind: 'value', value };
  if (schema.type === 'array') {
    if (!isValueArray(value)) return undefined;
    const rows = value.map((item, id) => ({ id, value: draftOf(schema.items, item) }));
    return { kind: 'array', rows };
  }
  if (!isValueObject(value)) return undefined;
  switch (schema.type) {
    case 'record': {
      const rows = Object.entries(value).map(([key, item], id) => ({
        id,
        key,
        value: draftOf(schema.values, item),
      }));
      return { kind: 'record', rows };
    }
    case 'struct':
      return structDraft(schema, value);
    case 'union':
      return unionDraft(schema, value);
  }
}

function structDraft(schema: StructSchema, value: Members): StructDraft {
  const fields = Object.entries(schema.fields)
    .filter(([, field]) => !isActor(field))
    .map(([name, field]) => {
      const member = Object.hasOwn(value, name) ? value[name] : undefined;
      return [name, draftOf(field, member)] as const;
    });
  const unknown = Object.entries(value).filter(([name]) => !Object.hasOwn(schema.fields, name));
  return {
    kind: 'struct',
    fields: Object.fromEntries(fields),
    unknown: Object.fromEntries(unknown),
  };
}

function unionDraft(schema: UnionSchema, value: Members): UnionDraft | undefined {
  const tag = Object.hasOwn(value, schema.tag) ? value[schema.tag] : undefined;
  if (typeof tag !== 'string') return undefined;
  const variant = variantSchema(schema, tag);
  if (variant === undefined) return undefined;
  const members = Object.entries(value).filter(([name]) => name !== schema.tag);
  return { kind: 'union', tag, variant: draftOf(variant, Object.fromEntries(members)) };
}

function emptyDraft(schema: ValueSchema): Draft {
  if (schema.type === 'void') return { kind: 'absent' };
  const preset = schema.default === undefined ? undefined : givenDraft(schema, schema.default);
  if (preset !== undefined) return preset;
  if (schema.optional === true) return { kind: 'absent' };
  switch (schema.type) {
    case 'primitive':
      return schema.format === 'bool' ? { kind: 'value', value: false } : { kind: 'absent' };
    case 'struct':
      return structDraft(schema, {});
    // the page shows no rows, and that is what is sent
    case 'array':
      return { kind: 'array', rows: [] };
    case 'record':
      return { kind: 'record', rows: [] };
    case 'union':
      return { kind: 'absent' };
  }
}
