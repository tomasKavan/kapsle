import { describe, expect, it } from 'vitest';

import { channelAddress } from './channel-address.js';
import type { FirstAddress } from './first-address.js';

interface Row {
  readonly name: string;
  readonly first: FirstAddress;
  /** One entry per channel, so its length is the `count`. */
  readonly channels: readonly { readonly addr: number; readonly bitOffset?: number }[];
}

/** Channels of a register or bit space: `addr` only. */
const at = (...addresses: number[]) => addresses.map((addr) => ({ addr }));

/** A bit of a register. */
const bit = (addr: number, bitOffset: number) => ({ addr, bitOffset });

const registers: readonly Row[] = [
  {
    name: 'uint8, default stride 1',
    first: { space: 'holdingReg', addr: 10, encoding: 'uint8' },
    channels: at(10, 11, 12),
  },
  {
    name: 'uint16, default stride 1',
    first: { space: 'holdingReg', addr: 10, encoding: 'uint16' },
    channels: at(10, 11, 12),
  },
  {
    name: 'int16, default stride 1',
    first: { space: 'inputReg', addr: 0, encoding: 'int16' },
    channels: at(0, 1, 2),
  },
  {
    name: 'uint32, default stride 2',
    first: { space: 'holdingReg', addr: 3, encoding: 'uint32' },
    channels: at(3, 5, 7),
  },
  {
    name: 'float32, default stride 2',
    first: { space: 'inputReg', addr: 100, encoding: 'float32' },
    channels: at(100, 102, 104),
  },
];

const registerGaps: readonly Row[] = [
  {
    name: 'uint16 every 5th register',
    first: { space: 'holdingReg', addr: 10, encoding: 'uint16', stride: 5 },
    channels: at(10, 15, 20),
  },
  {
    name: 'uint32 every 4th register',
    first: { space: 'inputReg', addr: 3, encoding: 'uint32', stride: 4 },
    channels: at(3, 7, 11),
  },
];

const registerBits: readonly Row[] = [
  {
    name: 'default bitStride 1',
    first: { space: 'holdingReg', addr: 1, encoding: 'bool', bitOffset: 0 },
    channels: [bit(1, 0), bit(1, 1), bit(1, 2)],
  },
  {
    name: 'the 16-bit crossing',
    first: { space: 'holdingReg', addr: 4, encoding: 'bool', bitOffset: 14 },
    channels: [bit(4, 14), bit(4, 15), bit(5, 0), bit(5, 1)],
  },
  {
    name: 'a bitStride that skips bits',
    first: { space: 'inputReg', addr: 4, encoding: 'bool', bitOffset: 4, bitStride: 6 },
    channels: [bit(4, 4), bit(4, 10), bit(5, 0), bit(5, 6)],
  },
  {
    name: 'a bitStride that skips registers',
    first: { space: 'holdingReg', addr: 7, encoding: 'bool', bitOffset: 0, bitStride: 35 },
    channels: [bit(7, 0), bit(9, 3), bit(11, 6)],
  },
  {
    name: 'bitStride 16 keeps the bit',
    first: { space: 'holdingReg', addr: 20, encoding: 'bool', bitOffset: 3, bitStride: 16 },
    channels: [bit(20, 3), bit(21, 3), bit(22, 3)],
  },
];

const singleBits: readonly Row[] = [
  {
    name: 'coil, default stride 1',
    first: { space: 'coil', addr: 13, encoding: 'bool' },
    channels: at(13, 14, 15),
  },
  {
    name: 'discreteInput, default stride 1',
    first: { space: 'discreteInput', addr: 0, encoding: 'bool' },
    channels: at(0, 1, 2),
  },
  {
    name: 'coil, a stride with gaps',
    first: { space: 'coil', addr: 13, encoding: 'bool', stride: 8 },
    channels: at(13, 21, 29),
  },
  {
    name: 'discreteInput, a stride with gaps',
    first: { space: 'discreteInput', addr: 2, encoding: 'bool', stride: 3 },
    channels: at(2, 5, 8),
  },
];

function addressesOf({ first, channels }: Row) {
  return channels.map((_, channel) => channelAddress(first, channel));
}

describe('channelAddress', () => {
  it.each(registers)('[38 §3.4] register: $name', (row) => {
    expect(addressesOf(row)).toEqual(row.channels);
  });

  it.each(registerGaps)('[38 §3.4] register with gaps: $name', (row) => {
    expect(addressesOf(row)).toEqual(row.channels);
  });

  it.each(registerBits)('[38 §3.4] bool in a register: $name', (row) => {
    expect(addressesOf(row)).toEqual(row.channels);
  });

  it.each(singleBits)('[38 §3.4] $name', (row) => {
    expect(addressesOf(row)).toEqual(row.channels);
  });
});
