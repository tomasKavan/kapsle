import type { Value } from '@kapsle/module-sdk';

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

/** `members` with each value run through `change`. */
export function mapMembers(members: Members, change: (member: Value, key: string) => Value): Value {
  return Object.fromEntries(
    Object.entries(members).map(([key, member]) => [key, change(member, key)]),
  );
}
