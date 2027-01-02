import type {
  Annotations,
  LocalizedText,
  PrimitiveSchema,
  Semantics,
  UnionSchema,
  ValueSchema,
} from '@kapsle/client';

import { isActor } from './is-actor.js';
import { variantSchema } from './variant-schema.js';

/** When the value of a control is sent: with a submit, or on each change (34-02-02 §9.3). */
export type SentWhen = 'on-submit' | 'at-once';

/** One choice of a closed set. */
export interface SelectOption {
  readonly value: string | number;
  /** Without an `enumLabels` entry the value itself, as text. */
  readonly label: LocalizedText;
}

/** One input of a form with its label. */
export interface FormField {
  /** The name of the member. Empty for an item of an array and the value of a record. */
  readonly name: string;
  /** Without a `label` in the schema the name. */
  readonly label: LocalizedText;
  readonly hint: LocalizedText | undefined;
  /** The member may be absent, so the field can be cleared. */
  readonly optional: boolean;
  readonly control: FormControl;
}

/** The input of a schema (06 §4). */
export type FormControl =
  | { readonly kind: 'checkbox' }
  /** Acts at once. */
  | { readonly kind: 'switch' }
  /** Every number format, `int64` and `uint64` too. */
  | {
      readonly kind: 'number';
      readonly unit: string | undefined;
      readonly min: number | undefined;
      readonly max: number | undefined;
      readonly step: number | undefined;
    }
  /** `secret`: hides what is typed, and never shows the value it was given. */
  | { readonly kind: 'text'; readonly unit: string | undefined; readonly secret: boolean }
  /** A date and time in the time zone of the browser, typed as `2027-01-02T15:04:05`. */
  | { readonly kind: 'timestamp' }
  /** A value typed as JSON, in a textarea: `json`, `schema`. */
  | { readonly kind: 'json' }
  /** A `text`: one line for a plain string, JSON for a value with several languages. */
  | { readonly kind: 'localized-text' }
  /** `search`: over 10 options (34-02-02 §9.3). */
  | {
      readonly kind: 'select';
      readonly options: readonly SelectOption[];
      readonly search: boolean;
    }
  /** A select filled from `$refs` (09 §3.13). */
  | { readonly kind: 'ref'; readonly ref: NonNullable<Semantics['ref']> }
  /** In the order of the schema, without its `actor` members (29 §5). */
  | { readonly kind: 'struct'; readonly fields: readonly FormField[] }
  /** `tag` is the selector, a `select`. A variant that declares the tag too does not repeat it. */
  | {
      readonly kind: 'union';
      readonly tag: FormField;
      readonly variants: Readonly<Record<string, FormControl>>;
    }
  | { readonly kind: 'array'; readonly item: FormField }
  | { readonly kind: 'record'; readonly value: FormField }
  /** `void`: nothing to fill in. */
  | { readonly kind: 'none' };

/** The input of `schema`. `sent` decides between a checkbox and a switch. */
export function formControl(schema: ValueSchema, sent: SentWhen = 'on-submit'): FormControl {
  switch (schema.type) {
    case 'void':
      return { kind: 'none' };
    case 'primitive':
      return primitiveControl(schema, sent);
    case 'array':
      return { kind: 'array', item: formField('', schema.items) };
    case 'record':
      return { kind: 'record', value: formField('', schema.values) };
    case 'struct': {
      const shown = Object.entries(schema.fields).filter(([, field]) => !isActor(field));
      return { kind: 'struct', fields: shown.map(([name, field]) => formField(name, field)) };
    }
    case 'union':
      return unionControl(schema);
  }
}

function primitiveControl(schema: PrimitiveSchema, sent: SentWhen): FormControl {
  const { format, unit, min, max, step, enumValues, ref } = schema;
  // first: a select would show what is set
  if (schema.sensitive === true) return { kind: 'text', unit, secret: true };
  if (ref !== undefined) return { kind: 'ref', ref };
  if (enumValues !== undefined) return selectControl(enumOptions(schema, enumValues));
  switch (format) {
    case 'bool':
      return { kind: sent === 'at-once' ? 'switch' : 'checkbox' };
    case 'string':
    case 'bytes':
    case 'tlv8':
      return { kind: 'text', unit, secret: false };
    case 'int8':
    case 'int16':
    case 'int32':
    case 'int64':
    case 'uint8':
    case 'uint16':
    case 'uint32':
    case 'uint64':
    case 'float32':
    case 'float64':
      return { kind: 'number', unit, min, max, step };
    case 'timestamp':
      return { kind: 'timestamp' };
    case 'json':
    case 'schema':
      return { kind: 'json' };
    case 'text':
      return { kind: 'localized-text' };
  }
}

// 34-02-02 §9.3
const MAX_WITHOUT_SEARCH = 10;

function selectControl(options: readonly SelectOption[]): FormControl {
  return { kind: 'select', options, search: options.length > MAX_WITHOUT_SEARCH };
}

function enumOptions(
  { format, enumLabels }: PrimitiveSchema,
  values: readonly (string | number)[],
): readonly SelectOption[] {
  // such a number is a decimal text on the wire (06 §2)
  const isText = format === 'int64' || format === 'uint64';
  return values.map((value) => {
    const text = String(value);
    return { value: isText ? text : value, label: enumLabels?.[text] ?? text };
  });
}

function unionControl(schema: UnionSchema): FormControl {
  const variants = Object.keys(schema.variants).flatMap((tag) => {
    const variant = variantSchema(schema, tag);
    return variant === undefined ? [] : [formField(tag, variant)];
  });
  return {
    kind: 'union',
    tag: {
      name: schema.tag,
      label: schema.tag,
      hint: undefined,
      optional: false,
      control: selectControl(variants.map(({ name, label }) => ({ value: name, label }))),
    },
    variants: Object.fromEntries(variants.map(({ name, control }) => [name, control])),
  };
}

function formField(name: string, schema: ValueSchema): FormField {
  const { label, hint, optional }: Annotations = schema.type === 'void' ? {} : schema;
  return {
    name,
    label: label ?? name,
    hint,
    optional: optional === true,
    control: formControl(schema),
  };
}
