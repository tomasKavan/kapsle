import type { Brand } from './brand.js';

/** Orders the events of one driver: higher is newer for the same address (05 §7.1). */
export type Seq = Brand<number, 'Seq'>;

function isSeq(value: number): value is Seq {
  return Number.isInteger(value) && value >= 0;
}

/**
 * The only way to make a `Seq`.
 *
 * @throws RangeError when `value` is not a whole number of 0 or more
 */
export function seq(value: number): Seq {
  if (!isSeq(value)) throw new RangeError(`not a sequence number: ${String(value)}`);
  return value;
}
