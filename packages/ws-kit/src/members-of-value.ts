import type { Value } from '@kapsle/client';

export type Members = Readonly<Record<string, Value>>;

/** Whether `value` is an object with members: no array, no bytes, not `null`. */
export function isMembers(value: Value | undefined): value is Members {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    !(value instanceof Uint8Array)
  );
}
