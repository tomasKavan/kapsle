import type { PrimitiveSchema, ValueSchema } from '@kapsle/client';
import { h, resolveComponent, type VNode } from 'vue';

import { ActionButton } from '../kit/action-button.js';
import type { DisabledReason } from '../kit/button-state.js';
import type { useText } from '../kit/use-text.js';
import type { Draft, DraftEntry, DraftRow } from './draft.js';
import { drawInput, isInputControl, type InputControl } from './draw-input.js';
import type { DraftEdit, FieldPath } from './edit-draft.js';
import type { FormControl, FormField } from './form-control.js';
import type { RefSource } from './ref-source.js';

/** The form around the fields. */
export interface FieldsContext {
  /** Unique on the page: the ids of the groups start with it. */
  readonly id: string;
  readonly refs: RefSource;
  readonly text: ReturnType<typeof useText>;
  /** What is wrong at a field, or at the key of a record row; `undefined` when nothing is. */
  readonly errorAt: (at: FieldPath, onKey?: boolean) => string | undefined;
  readonly edit: (at: FieldPath, edit: DraftEdit) => void;
}

/** One field at its place in the draft. */
export interface PlacedField {
  readonly field: FormField;
  readonly schema: ValueSchema;
  readonly draft: Draft;
  readonly at: FieldPath;
}

/** The members of a struct or a union, without a frame of their own. */
export interface PlacedMembers {
  readonly control: FormControl;
  readonly schema: ValueSchema;
  readonly draft: Draft;
  readonly at: FieldPath;
}

type Drawn = VNode | undefined;
type GroupControl = Exclude<FormControl, InputControl | { readonly kind: 'none' }>;

const ABSENT: Draft = { kind: 'absent' };
const TAG: PrimitiveSchema = { type: 'primitive', format: 'string' };

/** A field with its label, hint and error: an input, or a group of fields. */
export function drawField(form: FieldsContext, place: PlacedField): Drawn {
  const { control } = place.field;
  if (control.kind === 'none') return undefined;
  return isInputControl(control)
    ? drawSingle(form, place, control)
    : drawGroup(form, place, control);
}

/** The fields of a struct; of a union its selector and the fields of the picked variant. */
export function drawMembers(form: FieldsContext, place: PlacedMembers): readonly Drawn[] {
  const { control, schema, draft, at } = place;
  if (control.kind === 'struct' && schema.type === 'struct' && draft.kind === 'struct') {
    return control.fields.map((field) => {
      const member = schema.fields[field.name];
      return member === undefined
        ? undefined
        : drawField(form, {
            field,
            schema: member,
            draft: draft.fields[field.name] ?? ABSENT,
            at: [...at, field.name],
          });
    });
  }
  if (control.kind !== 'union' || schema.type !== 'union') return [];
  const picked = draft.kind === 'union' ? draft : undefined;
  const selector = drawField(form, {
    field: control.tag,
    schema: TAG,
    draft: picked === undefined ? ABSENT : { kind: 'value', value: picked.tag },
    at: [...at, control.tag.name],
  });
  const variant = picked === undefined ? undefined : control.variants[picked.tag];
  const variantSchema = picked === undefined ? undefined : schema.variants[picked.tag];
  if (picked === undefined || variant === undefined || variantSchema === undefined) {
    return [selector];
  }
  return [
    selector,
    h(
      'div',
      // a field of the same name in another variant is another field
      { key: `variant ${picked.tag}`, class: 'grid gap-4 empty:hidden' },
      [
        ...drawMembers(form, {
          control: variant,
          schema: variantSchema,
          draft: picked.variant,
          at,
        }),
      ],
    ),
  ];
}

const iconButton = (
  label: string,
  icon: string,
  onClick: () => void,
  disabled?: DisabledReason,
): VNode =>
  h(ActionButton, { look: 'ghost', size: 'sm', iconOnly: true, label, icon, disabled, onClick });

const textButton = (label: string, icon: string, onClick: () => void): VNode =>
  h(ActionButton, { look: 'outline', size: 'sm', label, icon, onClick });

/** What the user can only undo with a button: a pick, and a secret that is not shown. */
const canClear = ({ field, draft }: PlacedField, control: InputControl): boolean =>
  field.optional &&
  draft.kind === 'value' &&
  (control.kind === 'checkbox' ||
    control.kind === 'select' ||
    control.kind === 'ref' ||
    (control.kind === 'text' && control.secret));

function drawSingle(form: FieldsContext, place: PlacedField, control: InputControl): VNode {
  const { field, schema, draft, at } = place;
  const { text } = form;
  const label = text(field.label);
  const onEdit = (edit: DraftEdit): void => {
    form.edit(at, edit);
  };
  return h(
    resolveComponent('UFormField'),
    {
      key: field.name,
      class: 'min-w-0',
      label,
      description: field.hint === undefined ? undefined : text(field.hint),
      hint: field.optional ? text({ en: 'Optional' }) : undefined,
      error: form.errorAt(at),
    },
    {
      default: () =>
        h('div', { class: 'flex items-start gap-2' }, [
          drawInput({ control, schema, draft, refs: form.refs, text, onEdit }),
          canClear(place, control)
            ? iconButton(`${text({ en: 'Clear' })} ${label}`, 'close', () => {
                onEdit({ kind: 'clear' });
              })
            : undefined,
        ]),
    },
  );
}

function drawGroup(form: FieldsContext, place: PlacedField, control: GroupControl): VNode {
  const { field, schema, draft, at } = place;
  const { text } = form;
  const label = text(field.label);
  const error = form.errorAt(at);
  const notesId = `${form.id}-${at.map((step) => encodeURIComponent(step)).join('-')}-notes`;
  const hasNotes = field.hint !== undefined || error !== undefined;
  const isAbsent = draft.kind === 'absent';

  return h(
    'fieldset',
    {
      key: field.name,
      class: 'grid min-w-0 gap-4 rounded-md border border-default px-3 pt-1 pb-3',
      'aria-describedby': hasNotes ? notesId : undefined,
    },
    [
      h('legend', { class: 'px-1 text-sm font-medium' }, label),
      hasNotes
        ? h('div', { id: notesId, class: 'text-xs' }, [
            field.hint === undefined
              ? undefined
              : h('p', { class: 'text-muted' }, text(field.hint)),
            error === undefined ? undefined : h('p', { class: 'text-error' }, error),
          ])
        : undefined,
      ...(control.kind === 'array' || control.kind === 'record'
        ? [drawRows(form, place, control)]
        : drawMembers(form, { control, schema, draft, at })),
      field.optional && (!isAbsent || control.kind === 'struct')
        ? h('div', { key: 'optional' }, [
            isAbsent
              ? textButton(`${text({ en: 'Fill in' })} ${label}`, 'lucide:plus', () => {
                  form.edit(at, { kind: 'open' });
                })
              : textButton(`${text({ en: 'Leave out' })} ${label}`, 'close', () => {
                  form.edit(at, { kind: 'clear' });
                }),
          ])
        : undefined,
    ],
  );
}

function drawRows(
  form: FieldsContext,
  { field, schema, draft, at }: PlacedField,
  control: Extract<GroupControl, { readonly kind: 'array' | 'record' }>,
): VNode {
  const { text } = form;
  const edit = (now: DraftEdit): void => {
    form.edit(at, now);
  };
  const rows =
    control.kind === 'array' && schema.type === 'array' && draft.kind === 'array'
      ? draft.rows.map((row, i) =>
          drawItem(form, {
            row,
            index: i,
            last: draft.rows.length - 1,
            item: control.item,
            schema: schema.items,
            listLabel: text(field.label),
            at,
            edit,
          }),
        )
      : control.kind === 'record' && schema.type === 'record' && draft.kind === 'record'
        ? draft.rows.map((row, i) =>
            drawEntry(form, {
              row,
              index: i,
              item: control.value,
              schema: schema.values,
              at,
              edit,
            }),
          )
        : [];
  return h('div', { key: 'rows', class: 'grid gap-3' }, [
    h('ul', { role: 'list', class: 'grid gap-3 empty:hidden' }, rows),
    h('div', [
      textButton(text({ en: 'Add' }), 'lucide:plus', () => {
        edit({ kind: 'add-row' });
      }),
    ]),
  ]);
}

interface PlacedRow<Row> {
  readonly row: Row;
  readonly index: number;
  readonly item: FormField;
  readonly schema: ValueSchema;
  /** Of the array or the record. */
  readonly at: FieldPath;
  readonly edit: (edit: DraftEdit) => void;
}

/** The field of a row; `name` is its label when the schema gives none. */
const drawRowField = (
  form: FieldsContext,
  { row, index, item, schema, at }: PlacedRow<DraftRow>,
  name: string,
): Drawn =>
  drawField(form, {
    field: { ...item, label: form.text(item.label) === '' ? name : item.label },
    schema,
    draft: row.value,
    at: [...at, index],
  });

function drawItem(
  form: FieldsContext,
  place: PlacedRow<DraftRow> & { readonly last: number; readonly listLabel: string },
): VNode {
  const { row, index, last, edit } = place;
  const { text } = form;
  const name = `${place.listLabel} ${String(index + 1)}`;
  const move = (label: string, icon: string, to: number, end: string): VNode =>
    iconButton(
      `${label} ${name}`,
      icon,
      () => {
        edit({ kind: 'move-row', row: index, to });
      },
      to < 0 || to > last ? { kind: 'text', text: end } : undefined,
    );
  return h('li', { key: row.id, class: 'flex items-start gap-2' }, [
    h('div', { class: 'min-w-0 flex-1' }, [drawRowField(form, place, name)]),
    h('div', { class: 'flex shrink-0' }, [
      move(text({ en: 'Move up' }), 'lucide:arrow-up', index - 1, text({ en: 'It is the first' })),
      move(
        text({ en: 'Move down' }),
        'lucide:arrow-down',
        index + 1,
        text({ en: 'It is the last' }),
      ),
      iconButton(`${text({ en: 'Remove' })} ${name}`, 'lucide:trash', () => {
        edit({ kind: 'remove-row', row: index });
      }),
    ]),
  ]);
}

function drawEntry(form: FieldsContext, place: PlacedRow<DraftEntry>): VNode {
  const { row, index, at, edit } = place;
  const { text } = form;
  const name = row.key === '' ? String(index + 1) : row.key;
  return h('li', { key: row.id, class: 'flex items-start gap-2' }, [
    h('div', { class: 'grid min-w-0 flex-1 gap-2 sm:grid-cols-2' }, [
      h(
        resolveComponent('UFormField'),
        {
          key: 'key',
          class: 'min-w-0',
          label: text({ en: 'Key' }),
          error: form.errorAt([...at, index], true),
        },
        {
          default: () =>
            h(resolveComponent('UInput'), {
              class: 'w-full',
              modelValue: row.key,
              'onUpdate:modelValue': (key: unknown) => {
                if (typeof key === 'string') edit({ kind: 'rename-row', row: index, key });
              },
            }),
        },
      ),
      drawRowField(form, place, text({ en: 'Value' })),
    ]),
    iconButton(`${text({ en: 'Remove' })} ${name}`, 'lucide:trash', () => {
      edit({ kind: 'remove-row', row: index });
    }),
  ]);
}
