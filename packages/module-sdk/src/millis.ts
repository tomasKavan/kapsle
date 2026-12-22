import type { Brand } from './brand.js';

/** A duration, or a point on a `Clock`'s scale, in milliseconds. Finite and not negative. */
export type Millis = Brand<number, 'Millis'>;

function isMillis(value: number): value is Millis {
  return Number.isFinite(value) && value >= 0;
}

/**
 * The only way to make a `Millis`.
 *
 * @throws RangeError when `value` is negative or not finite
 */
export function millis(value: number): Millis {
  if (!isMillis(value)) throw new RangeError(`not a duration in milliseconds: ${String(value)}`);
  return value;
}
