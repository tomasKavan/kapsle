import type { LocalizedText, Semantics, ValueSchema } from '@kapsle/client';

import { notImplemented } from '../not-implemented.js';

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
  return notImplemented('formControl', schema, sent);
}
