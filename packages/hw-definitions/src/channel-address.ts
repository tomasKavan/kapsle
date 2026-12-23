import { ENCODING_SIZE } from './encoding-size.js';
import type { FirstAddress } from './first-address.js';
import type { ResolvedAddress } from './resolved-address.js';

/** Bits of a Modbus register (38 §3.4). */
const REGISTER_BITS = 16;

/** The address of channel `channel`, counted from 0 (38 §3.4). */
export function channelAddress(
  first: FirstAddress,
  channel: number,
): Pick<ResolvedAddress, 'addr' | 'bitOffset'> {
  // Only a bool in a register has a bit.
  if (first.bitOffset === undefined) {
    return { addr: first.addr + channel * (first.stride ?? ENCODING_SIZE[first.encoding]) };
  }
  const bit = first.bitOffset + channel * (first.bitStride ?? 1);
  return {
    addr: first.addr + Math.floor(bit / REGISTER_BITS),
    bitOffset: bit % REGISTER_BITS,
  };
}
