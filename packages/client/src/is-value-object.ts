import { isValueArray } from './is-value-array.js';
import type { Value } from './value.js';

/** Whether a value is a JSON object: not `null`, not an array. */
export function isValueObject(value: Value): value is Readonly<Record<string, Value>> {
  return typeof value === 'object' && value !== null && !isValueArray(value);
}
