import type { PrimitiveSchema } from '@kapsle/client';

import { notImplemented } from '../not-implemented.js';
import type { Draft } from './draft.js';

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
  return notImplemented('shownEntry', schema, draft);
}
