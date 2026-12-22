import { describe, expect, it } from 'vitest';

import { millis } from './millis.js';

describe('[07 §4.1] millis', () => {
  it.each([-1, Number.NaN, Number.POSITIVE_INFINITY])('[07 §4.1] millis() rejects %s', (value) => {
    expect(() => millis(value)).toThrow(RangeError);
  });
});
