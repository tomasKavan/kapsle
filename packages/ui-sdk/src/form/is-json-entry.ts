import type { PrimitiveSchema } from '@kapsle/client';

import type { Draft } from './draft.js';
import { isValueObject } from './value-shape.js';

/** Whether the input of a single value holds JSON. That of a `text` does for several languages. */
export function isJsonEntry({ format }: PrimitiveSchema, draft: Draft): boolean {
  if (format === 'json' || format === 'schema') return true;
  if (format !== 'text') return false;
  if (draft.kind === 'typed') return draft.isJson;
  return draft.kind === 'value' && isValueObject(draft.value);
}
