import { describe, expect, it } from 'vitest';

import { decode } from './decode.js';
import type { Encoding } from './encoding.js';
import type { ResolvedAddress } from './resolved-address.js';

function register(encoding: Encoding, more: Partial<ResolvedAddress> = {}): ResolvedAddress {
  return { space: 'holdingReg', addr: 0, encoding, scale: 1, integer: true, ...more };
}

describe('decode', () => {
  it.each([
    { bitOffset: 0, word: 0x0001, expected: true },
    { bitOffset: 0, word: 0xfffe, expected: false },
    { bitOffset: 5, word: 0x0020, expected: true },
    { bitOffset: 5, word: 0xffdf, expected: false },
    { bitOffset: 15, word: 0x8000, expected: true },
    { bitOffset: 15, word: 0x7fff, expected: false },
  ])('[38 §3.4] bool: bit $bitOffset of $word is $expected', ({ bitOffset, word, expected }) => {
    expect(decode(register('bool', { bitOffset, integer: false }), [word])).toBe(expected);
  });

  it.each(['coil', 'discreteInput'] as const)('[38 §3.4] %s: 0 | 1 is false | true', (space) => {
    const address = register('bool', { space, integer: false });
    expect(decode(address, [0])).toBe(false);
    expect(decode(address, [1])).toBe(true);
  });

  it.each([
    { word: 0x0000, expected: 0 },
    { word: 0x00ff, expected: 255 },
    { word: 0xff00, expected: 0 },
    { word: 0xab12, expected: 0x12 },
  ])('[38 §3.4] uint8: the low byte of $word is $expected', ({ word, expected }) => {
    expect(decode(register('uint8'), [word])).toBe(expected);
  });

  it.each([
    { encoding: 'uint16', word: 0x0000, expected: 0 },
    { encoding: 'uint16', word: 0xffff, expected: 65535 },
    { encoding: 'int16', word: 0x8000, expected: -32768 },
    { encoding: 'int16', word: 0xffff, expected: -1 },
    { encoding: 'int16', word: 0x7fff, expected: 32767 },
  ] as const)('[38 §3.4] $encoding: $word is $expected', ({ encoding, word, expected }) => {
    expect(decode(register(encoding), [word])).toBe(expected);
  });

  it.each([
    { words: [0x0000, 0x0000], expected: 0 },
    { words: [0x5678, 0x1234], expected: 0x12345678 },
    { words: [0x0000, 0x8000], expected: 2147483648 },
    { words: [0xffff, 0xffff], expected: 4294967295 },
  ])('[38 §3.4] uint32: low 16 bits first, $words is $expected', ({ words, expected }) => {
    expect(decode(register('uint32'), words)).toBe(expected);
  });

  it.each([
    { words: [0x0000, 0x3f80], expected: 1 },
    { words: [0x0fdb, 0x4049], expected: Math.fround(Math.PI) },
    { words: [0x0000, 0xc020], expected: -2.5 },
    { words: [0xffff, 0x7f7f], expected: 3.4028234663852886e38 },
  ])('[38 §3.4] float32: low 16 bits first, $words is $expected', ({ words, expected }) => {
    expect(decode(register('float32', { integer: false }), words)).toBe(expected);
  });

  it.each([
    { encoding: 'uint16', words: [1234], scale: 0.1, expected: 123.4 },
    { encoding: 'int16', words: [0xfffb], scale: 0.01, expected: -0.05 },
    { encoding: 'uint32', words: [0x0000, 0x0001], scale: 0.5, expected: 32768 },
    { encoding: 'float32', words: [0x0000, 0x3fc0], scale: 10, expected: 15 },
  ] as const)(
    '[38 §3.5] scale: $encoding $words × $scale is $expected, not rounded',
    ({ encoding, words, scale, expected }) => {
      expect(decode(register(encoding, { scale, integer: false }), words)).toBeCloseTo(
        expected,
        10,
      );
    },
  );

  it.each([
    { encoding: 'uint16', words: [1234], scale: 0.1, expected: 123 },
    { encoding: 'uint16', words: [1236], scale: 0.1, expected: 124 },
    { encoding: 'int16', words: [0xfffa], scale: 0.3, expected: -2 },
    { encoding: 'float32', words: [0x0000, 0x4020], scale: 1.1, expected: 3 },
  ] as const)(
    '[38 §3.5] scale: an integer type rounds $encoding $words × $scale to $expected',
    ({ encoding, words, scale, expected }) => {
      expect(decode(register(encoding, { scale }), words)).toBe(expected);
    },
  );

  // Too few words is a bug of the caller, so it throws (basics/02-Coding.md §2.1).
  it.each([
    { address: register('uint16'), enough: [1], short: [] },
    { address: register('uint32'), enough: [1, 0], short: [1] },
    { address: register('float32', { integer: false }), enough: [0, 0x3f80], short: [0] },
    { address: register('bool', { bitOffset: 0, integer: false }), enough: [1], short: [] },
    { address: register('bool', { space: 'coil', integer: false }), enough: [1], short: [] },
  ])(
    '[38 §5] $address.space $address.encoding: too few words throw',
    ({ address, enough, short }) => {
      // The first line keeps the test from passing on a function that always throws.
      expect(() => decode(address, enough)).not.toThrow();
      expect(() => decode(address, short)).toThrow();
    },
  );
});
