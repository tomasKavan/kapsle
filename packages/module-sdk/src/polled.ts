import type { ReadingType } from './endpoint-types.js';
import type { Infer, ValueType } from './value-type.js';

/** A `reading` of a polled source: the fields, and when they were read (09 §3.3, 12 §5). */
export function polled<F extends Record<string, ValueType<unknown>>>(
  fields: F,
  opts?: { subscribe?: boolean },
): ReadingType<{ [K in keyof F]: Infer<F[K]> } & { polled: { readAt: Date; stale: boolean } }> {
  throw new Error('NotImplemented', { cause: [fields, opts] });
}
