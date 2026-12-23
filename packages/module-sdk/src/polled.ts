import { reading, type ReadingType } from './endpoint-types.js';
import type { Infer, ValueType } from './value-type.js';
import { Values } from './values.js';

/** A `reading` of a polled source: the fields, and when they were read (09 §3.3, 12 §5). */
export function polled<F extends Record<string, ValueType<unknown>>>(
  fields: F,
  opts?: { subscribe?: boolean },
): ReadingType<{ [K in keyof F]: Infer<F[K]> } & { polled: { readAt: Date; stale: boolean } }> {
  const stamp = Values.struct({ readAt: Values.timestamp(), stale: Values.bool() });
  return reading(Values.struct({ ...fields, polled: stamp }), opts);
}
