import type { Brand } from './brand.js';
import { notImplemented } from './not-implemented.js';

/** Orders the events of one driver: higher is newer for the same address (05 §7.1). */
export type Seq = Brand<number, 'Seq'>;

/**
 * The only way to make a `Seq`.
 *
 * @throws RangeError when `value` is not a whole number of 0 or more
 */
export function seq(value: number): Seq {
  return notImplemented(value);
}
