import { describe, expect, it } from 'vitest';

import { seq } from './seq.js';

describe('[05 §2] seq', () => {
  it.each([0, 7])('[05 §2] seq() takes %d', (value) => {
    expect(seq(value)).toBe(value);
  });

  it.each([-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])('[05 §2] seq() rejects %s', (value) => {
    expect(() => seq(value)).toThrow(RangeError);
  });
});
