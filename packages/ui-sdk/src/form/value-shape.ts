import type { Value } from '@kapsle/client';

/** `Array.isArray` alone does not narrow a readonly array. */
export function isValueArray(value: Value): value is readonly Value[] {
  return Array.isArray(value);
}

/** Whether a value is a JSON object: not `null`, not an array. */
export function isValueObject(value: Value): value is Readonly<Record<string, Value>> {
  return typeof value === 'object' && value !== null && !isValueArray(value);
}
