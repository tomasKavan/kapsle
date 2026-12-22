import type { Issue } from './issue.js';
import type { ValueSchema } from './value-schema.js';
import type { Value } from './value.js';

/**
 * Checks data against a schema and returns every issue at once.
 *
 * @param opts.limits `binding` also reports limits and unknown fields (06 §5.1). Default `advisory`.
 */
export function checkValue(
  schema: ValueSchema,
  wire: Value,
  opts?: { limits?: 'advisory' | 'binding' },
): Issue[] {
  throw new Error(`NotImplemented: checkValue ${JSON.stringify({ schema, wire, opts })}`);
}
