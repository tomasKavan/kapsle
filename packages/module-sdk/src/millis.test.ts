import { describe, expect, it } from 'vitest';

import { millis } from './millis.js';

describe('[02 §1.1] millis', () => {
  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('[02 §1.1] millis() rejects %s', (value) => {
    expect(() => millis(value)).toThrow(RangeError);
  });
});
