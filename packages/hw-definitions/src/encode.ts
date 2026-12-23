import type { Loaded } from './loaded.js';
import type { ResolvedAddress } from './resolved-address.js';

/**
 * The words to write `value` to `address` (38 §3.4, §3.5).
 * A `bool` in a register needs `current`, the register as it is: the other bits are kept.
 */
export function encode(
  address: ResolvedAddress,
  value: number | boolean,
  current?: number,
): Loaded<readonly number[]> {
  throw new Error(
    `NotImplemented: encode of ${String(value)} to ${address.space} (${String(current)})`,
  );
}
