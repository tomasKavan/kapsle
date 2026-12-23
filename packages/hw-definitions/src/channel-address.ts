import type { FirstAddress } from './first-address.js';
import type { ResolvedAddress } from './resolved-address.js';

/** The address of channel `channel`, counted from 0 (38 §3.4). */
export function channelAddress(
  first: FirstAddress,
  channel: number,
): Pick<ResolvedAddress, 'addr' | 'bitOffset'> {
  throw new Error(`NotImplemented: channelAddress of ${first.space}, channel ${String(channel)}`);
}
