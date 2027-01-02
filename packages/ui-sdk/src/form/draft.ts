import type { Value, ValueSchema } from '@kapsle/client';

import { notImplemented } from '../not-implemented.js';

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
  return notImplemented('draftOf', schema, value);
}
