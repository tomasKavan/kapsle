import type { Brand } from './brand.js';
import { isInstanceId } from './instance-id.js';

/** The key of an instance under `drivers:`. The only addressable id (05 §3). */
export type DriverId = Brand<string, 'DriverId'>;

function isDriverId(value: string): value is DriverId {
  return isInstanceId(value);
}

/**
 * The only way to make a `DriverId`.
 *
 * @throws RangeError when `value` is not an instance id (02 §7)
 */
export function driverId(value: string): DriverId {
  if (!isDriverId(value)) throw new RangeError(`not an instance id: ${JSON.stringify(value)}`);
  return value;
}
