/** Throws a `RangeError` unless `value` is a whole number from `min` to `max`; returns it. */
export function checkInteger(name: string, value: number, min: number, max: number): number {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new RangeError(`${name} takes ${String(min)}-${String(max)}, not ${String(value)}`);
  }
  return value;
}
