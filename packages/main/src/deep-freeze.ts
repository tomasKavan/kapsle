/** Freezes `value` and all it holds: what is loaded from outside never changes (basics/02 §1.4). */
export function deepFreeze<T>(value: T): T {
  // bytes stay as they are: `Object.freeze` throws on a view with elements
  if (typeof value === 'object' && value !== null && !ArrayBuffer.isView(value)) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}
