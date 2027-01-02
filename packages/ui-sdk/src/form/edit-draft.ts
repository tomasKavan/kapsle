import type {
  ArraySchema,
  PrimitiveSchema,
  RecordSchema,
  UnionSchema,
  Value,
  ValueSchema,
} from '@kapsle/client';

import { draftOf, type Draft } from './draft.js';
import { draftPart, variantPart } from './draft-part.js';
import { changeRow, moveRow, nextRowId, removeRow } from './edit-rows.js';
import { isJsonEntry } from './is-json-entry.js';
import { variantSchema } from './variant-schema.js';

/**
 * Where a field is in a draft: names of members, and the index of a row of an array or a record.
 * The members of a variant are at the union itself, its selector at the name of the tag.
 *
 * ```ts
 * []                        // the form itself
 * ['transport', 'port']
 * ['devices', 0, 'unit']
 * ['rates', 1]              // the second row of a record, whatever its key
 * ```
 */
export type FieldPath = readonly (string | number)[];

/** One act of the user on one field. */
export type DraftEdit =
  /** An empty text makes the field `absent`, but for a string that is not optional: that is `''`. */
  | { readonly kind: 'type'; readonly text: string }
  /** A checkbox, a switch, a select or a ref. On the selector of a union it picks the variant. */
  | { readonly kind: 'pick'; readonly value: Value }
  /** Removes an optional member. */
  | { readonly kind: 'clear' }
  /** Opens an optional struct that is absent, with its defaults. */
  | { readonly kind: 'open' }
  /** At the array or the record, as the other edits of a row. It opens an absent one. */
  | { readonly kind: 'add-row' }
  | { readonly kind: 'remove-row'; readonly row: number }
  /** `to`: the index of the row afterwards. */
  | { readonly kind: 'move-row'; readonly row: number; readonly to: number }
  | { readonly kind: 'rename-row'; readonly row: number; readonly key: string };

/**
 * The draft after an edit; the given one stays as it is.
 *
 * @throws when there is no such field, or it cannot take this edit
 */
export function editDraft(
  schema: ValueSchema,
  draft: Draft,
  at: FieldPath,
  edit: DraftEdit,
): Draft {
  const [step, ...rest] = at;
  if (step === undefined) return editField(schema, draft, edit);
  if (schema.type === 'union') {
    if (step === schema.tag && rest.length === 0) return editSelector(schema, draft, edit);
    const variant = variantPart({ schema, draft });
    if (variant === undefined || draft.kind !== 'union') throw noField(step);
    return { ...draft, variant: editDraft(variant.schema, variant.draft, at, edit) };
  }
  const part = draftPart({ schema, draft }, step);
  if (part === undefined) throw noField(step);
  return withPart(draft, step, editDraft(part.schema, part.draft, rest, edit));
}

const noField = (step: string | number): Error => new Error(`no field ${String(step)}`);
const cannotTake = (field: string, edit: DraftEdit): Error =>
  new Error(`a ${field} cannot take the edit ${edit.kind}`);

/** The draft with another `value` at a step it has. */
function withPart(draft: Draft, step: string | number, value: Draft): Draft {
  if (draft.kind === 'struct') return { ...draft, fields: { ...draft.fields, [step]: value } };
  if (typeof step === 'number') {
    if (draft.kind === 'array') {
      return { ...draft, rows: changeRow(draft.rows, step, (row) => ({ ...row, value })) };
    }
    if (draft.kind === 'record') {
      return { ...draft, rows: changeRow(draft.rows, step, (row) => ({ ...row, value })) };
    }
  }
  throw noField(step);
}

function editSelector(schema: UnionSchema, draft: Draft, edit: DraftEdit): Draft {
  if (edit.kind !== 'pick' || typeof edit.value !== 'string') throw cannotTake('selector', edit);
  const tag = edit.value;
  if (draft.kind === 'union' && draft.tag === tag) return draft;
  const variant = variantSchema(schema, tag);
  if (variant === undefined) throw new Error(`no variant ${tag}`);
  return { kind: 'union', tag, variant: draftOf(variant) };
}

function editField(schema: ValueSchema, draft: Draft, edit: DraftEdit): Draft {
  switch (edit.kind) {
    case 'type':
      if (schema.type === 'primitive' && schema.format !== 'bool') {
        return typedDraft(schema, draft, edit.text);
      }
      break;
    case 'pick':
      if (schema.type === 'primitive') return { kind: 'value', value: edit.value };
      break;
    case 'clear':
      if (schema.type !== 'void' && schema.optional === true) return { kind: 'absent' };
      break;
    case 'open':
      if (schema.type === 'struct' && draft.kind === 'absent') return draftOf(schema, {});
      break;
    case 'add-row':
    case 'remove-row':
    case 'move-row':
    case 'rename-row':
      if (schema.type === 'array') return editArray(schema, draft, edit);
      if (schema.type === 'record') return editRecord(schema, draft, edit);
      break;
  }
  throw cannotTake(schema.type, edit);
}

function typedDraft(schema: PrimitiveSchema, draft: Draft, text: string): Draft {
  const isEmpty =
    schema.format === 'string' ? text === '' && schema.optional === true : text.trim() === '';
  if (isEmpty) return { kind: 'absent' };
  return { kind: 'typed', text, isJson: isJsonEntry(schema, draft) };
}

type RowEdit = Extract<DraftEdit, { readonly kind: `${string}-row` }>;

function editArray(schema: ArraySchema, draft: Draft, edit: RowEdit): Draft {
  const rows = draft.kind === 'array' ? draft.rows : [];
  switch (edit.kind) {
    case 'add-row': {
      const row = { id: nextRowId(rows), value: draftOf(schema.items) };
      return { kind: 'array', rows: [...rows, row] };
    }
    case 'remove-row':
      return { kind: 'array', rows: removeRow(rows, edit.row) };
    case 'move-row':
      return { kind: 'array', rows: moveRow(rows, edit.row, edit.to) };
    case 'rename-row':
      throw cannotTake('array', edit);
  }
}

function editRecord(schema: RecordSchema, draft: Draft, edit: RowEdit): Draft {
  const rows = draft.kind === 'record' ? draft.rows : [];
  switch (edit.kind) {
    case 'add-row': {
      const row = { id: nextRowId(rows), key: '', value: draftOf(schema.values) };
      return { kind: 'record', rows: [...rows, row] };
    }
    case 'remove-row':
      return { kind: 'record', rows: removeRow(rows, edit.row) };
    case 'move-row':
      return { kind: 'record', rows: moveRow(rows, edit.row, edit.to) };
    case 'rename-row': {
      const { key } = edit;
      return { kind: 'record', rows: changeRow(rows, edit.row, (row) => ({ ...row, key })) };
    }
  }
}
