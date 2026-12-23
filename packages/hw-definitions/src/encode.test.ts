import { describe, expect, it } from 'vitest';

import { encode } from './encode.js';
import type { Encoding } from './encoding.js';
import type { Loaded } from './loaded.js';
import type { ResolvedAddress } from './resolved-address.js';

function register(encoding: Encoding, more: Partial<ResolvedAddress> = {}): ResolvedAddress {
  const integer = encoding !== 'bool' && encoding !== 'float32';
  return { space: 'holdingReg', addr: 0, encoding, scale: 1, integer, ...more };
}

const coil = register('bool', { space: 'coil' });

const words = (...value: number[]) => ({ ok: true, value });

function expectFailure(result: Loaded<readonly number[]>): void {
  expect(result.ok).toBe(false);
  if (!result.ok) expect(result.issues.length).toBeGreaterThan(0);
}

describe('encode', () => {
  it.each([
    { encoding: 'uint8', value: 0, word: 0x0000 },
    { encoding: 'uint8', value: 255, word: 0x00ff },
    { encoding: 'uint16', value: 0, word: 0x0000 },
    { encoding: 'uint16', value: 65535, word: 0xffff },
    { encoding: 'int16', value: -32768, word: 0x8000 },
    { encoding: 'int16', value: -1, word: 0xffff },
    { encoding: 'int16', value: 32767, word: 0x7fff },
  ] as const)('[38 §3.4] $encoding: $value is written as $word', ({ encoding, value, word }) => {
    expect(encode(register(encoding), value)).toEqual(words(word));
  });

  it('[38 §3.4] uint8: the high byte is written 0, whatever the register holds', () => {
    expect(encode(register('uint8'), 0x12, 0xabcd)).toEqual(words(0x0012));
  });

  it.each([
    { encoding: 'uint32', value: 0, expected: [0x0000, 0x0000] },
    { encoding: 'uint32', value: 0x12345678, expected: [0x5678, 0x1234] },
    { encoding: 'uint32', value: 4294967295, expected: [0xffff, 0xffff] },
    { encoding: 'float32', value: 1.5, expected: [0x0000, 0x3fc0] },
    { encoding: 'float32', value: Math.fround(Math.PI), expected: [0x0fdb, 0x4049] },
    { encoding: 'float32', value: -2.5, expected: [0x0000, 0xc020] },
    { encoding: 'float32', value: 3.4028234663852886e38, expected: [0xffff, 0x7f7f] },
    { encoding: 'float32', value: -3.4028234663852886e38, expected: [0xffff, 0xff7f] },
  ] as const)(
    '[38 §3.4] $encoding: low 16 bits first, $value is $expected',
    ({ encoding, value, expected }) => {
      expect(encode(register(encoding), value)).toEqual(words(...expected));
    },
  );

  it('[38 §3.4] coil: false | true is written as 0 | 1 and needs no current', () => {
    expect(encode(coil, false)).toEqual(words(0));
    expect(encode(coil, true)).toEqual(words(1));
  });

  it.each([
    { bitOffset: 1, value: true, current: 0xa005, word: 0xa007 },
    { bitOffset: 0, value: false, current: 0xa005, word: 0xa004 },
    { bitOffset: 2, value: true, current: 0xa005, word: 0xa005 },
    { bitOffset: 3, value: false, current: 0xa005, word: 0xa005 },
    { bitOffset: 15, value: true, current: 0x0001, word: 0x8001 },
    { bitOffset: 15, value: false, current: 0xffff, word: 0x7fff },
    { bitOffset: 0, value: true, current: 0x0000, word: 0x0001 },
  ])(
    '[38 §3.5] bool in a register: bit $bitOffset of $current set to $value is $word',
    ({ bitOffset, value, current, word }) => {
      expect(encode(register('bool', { bitOffset }), value, current)).toEqual(words(word));
    },
  );

  it.each([
    { encoding: 'uint16', scale: 0.1, value: 0.3, expected: [3] },
    { encoding: 'uint16', scale: 10, value: 1234, expected: [123] },
    { encoding: 'int16', scale: 0.01, value: -0.05, expected: [0xfffb] },
    { encoding: 'uint32', scale: 0.5, value: 32768, expected: [0x0000, 0x0001] },
    { encoding: 'uint8', scale: 1, value: 6.8, expected: [7] },
  ] as const)(
    '[38 §3.5] scale: $value / $scale is rounded for $encoding',
    ({ encoding, scale, value, expected }) => {
      expect(encode(register(encoding, { scale }), value)).toEqual(words(...expected));
    },
  );

  it('[38 §3.5] scale: float32 is not rounded', () => {
    // 0.25 / 0.1 is 2.5
    expect(encode(register('float32', { scale: 0.1 }), 0.25)).toEqual(words(0x0000, 0x4020));
  });

  it.each([
    { encoding: 'uint8', value: -1 },
    { encoding: 'uint8', value: 256 },
    { encoding: 'uint16', value: -1 },
    { encoding: 'uint16', value: 65536 },
    { encoding: 'int16', value: -32769 },
    { encoding: 'int16', value: 32768 },
    { encoding: 'uint32', value: -1 },
    { encoding: 'uint32', value: 4294967296 },
    { encoding: 'float32', value: -1e39 },
    { encoding: 'float32', value: 1e39 },
  ] as const)('[38 §3.5] out of range: $value fails for $encoding', ({ encoding, value }) => {
    expectFailure(encode(register(encoding), value));
  });

  it('[38 §3.5] out of range: the scaled value is what is checked', () => {
    const address = register('uint16', { scale: 0.1 });
    expect(encode(address, 6553.5)).toEqual(words(65535));
    expectFailure(encode(address, 6553.6));
  });

  it.each([
    { encoding: 'uint16', inside: 65535.4, word: 0xffff, outside: 65535.6 },
    { encoding: 'int16', inside: -32768.4, word: 0x8000, outside: -32768.6 },
  ] as const)(
    '[38 §3.5] range is checked after rounding: $encoding takes $inside, not $outside',
    ({ encoding, inside, word, outside }) => {
      expect(encode(register(encoding), inside)).toEqual(words(word));
      expectFailure(encode(register(encoding), outside));
    },
  );

  describe.each(['uint8', 'uint16', 'int16', 'uint32'] as const)('%s', (encoding) => {
    it.each([Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])(
      '[38 §3.5] %s fails for an integer encoding',
      (value) => {
        expectFailure(encode(register(encoding), value));
      },
    );
  });

  it.each([true, false])('[38 §5] bool in a register: %s without current fails', (value) => {
    expectFailure(encode(register('bool', { bitOffset: 0 }), value));
  });

  it.each([
    { address: register('bool', { bitOffset: 0 }), value: 1 },
    { address: coil, value: 0 },
    { address: register('uint8'), value: true },
    { address: register('uint16'), value: true },
    { address: register('int16'), value: false },
    { address: register('uint32'), value: true },
    { address: register('float32'), value: false },
  ])('[38 §5] $value for $address.space $address.encoding fails', ({ address, value }) => {
    expectFailure(encode(address, value, 0));
  });

  it('[38 §5] the words are returned frozen, new on every call', () => {
    const first = encode(register('uint16'), 1);
    const second = encode(register('uint16'), 1);

    expect(first).toEqual(second);
    expect(first).not.toBe(second);
    expect(Object.isFrozen(first)).toBe(true);
    expect(first.ok && Object.isFrozen(first.value)).toBe(true);
    expect(first.ok && second.ok && first.value !== second.value).toBe(true);
  });

  it('[38 §5] a failure is returned frozen, new on every call', () => {
    const first = encode(register('uint16'), -1);
    const second = encode(register('uint16'), -1);

    expectFailure(first);
    expect(first).not.toBe(second);
    expect(Object.isFrozen(first)).toBe(true);
    expect(!first.ok && Object.isFrozen(first.issues)).toBe(true);
  });
});
