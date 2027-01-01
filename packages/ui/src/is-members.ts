import type { Value } from '@kapsle/module-sdk';

/** Whether a value is a JSON object: not `null`, not an array. */
export function isMembers(value: Value | undefined): value is Readonly<Record<string, Value>> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}
