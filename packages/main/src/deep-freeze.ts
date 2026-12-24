/** Freezes `value` and all it holds: what is loaded from outside never changes (basics/02 §1.4). */
export function deepFreeze<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    Object.values(value).forEach(deepFreeze);
    Object.freeze(value);
  }
  return value;
}
