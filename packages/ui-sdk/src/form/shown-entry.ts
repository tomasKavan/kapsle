import type { PrimitiveSchema, Value } from '@kapsle/client';

import type { Draft } from './draft.js';
import { isJsonEntry } from './is-json-entry.js';
import { toLocalDateTime } from './local-date-time.js';

/** What the input of a single value shows. */
export interface ShownEntry {
  /** What is in the input. For a `sensitive` member only what the user typed. */
  readonly text: string;
  /** The text is JSON, so the input is a textarea. */
  readonly isJson: boolean;
  /** A `sensitive` member holds a value or a ref that is not shown (06 §4). */
  readonly isSet: boolean;
}

/** What to show of a draft in its input. */
export function shownEntry(schema: PrimitiveSchema, draft: Draft): ShownEntry {
  const isJson = isJsonEntry(schema, draft);
  if (draft.kind === 'typed') return { text: draft.text, isJson, isSet: false };
  if (draft.kind !== 'value') return { text: '', isJson, isSet: false };
  if (schema.sensitive === true) return { text: '', isJson, isSet: true };
  return { text: textOf(schema, draft.value, isJson), isJson, isSet: false };
}

function textOf({ format }: PrimitiveSchema, value: Value, isJson: boolean): string {
  if (isJson) return JSON.stringify(value, null, 2);
  if (typeof value === 'string') return value;
  const time =
    format === 'timestamp' && typeof value === 'number' ? toLocalDateTime(value) : undefined;
  return time ?? JSON.stringify(value);
}
