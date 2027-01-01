import { createHash } from 'node:crypto';

/** In hex digits, as the example of 34-02-03 §7: enough to tell the versions of one package apart. */
const LENGTH = 12;

/** The start of the hash of `value` as JSON: a content key or a `build` (34-02-03 §7). */
export function shortHash(value: unknown): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, LENGTH);
}
