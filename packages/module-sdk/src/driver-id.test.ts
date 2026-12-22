import { describe, expect, it } from 'vitest';

import { driverId } from './driver-id.js';

describe('[05 §2] driverId', () => {
  it('[05 §2] driverId() takes letters, digits, `_` and `-`', () => {
    expect(driverId('PLC_2-a')).toBe('PLC_2-a');
  });

  it.each(['', 'a:b', 'a.b', 'a b', '$health'])('[05 §2] driverId() rejects "%s"', (value) => {
    expect(() => driverId(value)).toThrow(RangeError);
  });
});
