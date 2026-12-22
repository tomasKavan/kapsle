import type { Value } from './value.js';

/** `Array.isArray` alone does not narrow a readonly array. */
export function isValueArray(value: Value): value is readonly Value[] {
  return Array.isArray(value);
}
