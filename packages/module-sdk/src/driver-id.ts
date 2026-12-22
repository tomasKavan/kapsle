import type { Brand } from './brand.js';
import { notImplemented } from './not-implemented.js';

/** The key of an instance under `drivers:`. The only addressable id (05 §3). */
export type DriverId = Brand<string, 'DriverId'>;

/**
 * The only way to make a `DriverId`.
 *
 * @throws RangeError when `value` is not an instance id (02 §7)
 */
export function driverId(value: string): DriverId {
  return notImplemented(value);
}
