import { describe, expect, it } from 'vitest';

import { t35Ms } from './t35-ms.js';

const RTU = { kind: 'modbus-rtu', path: '/dev/fake', baudRate: 19200 } as const;

describe('[11 §2] t3.5', () => {
  it('[15 §5] is 2.0 ms at 19200 baud', () => {
    expect(t35Ms(RTU).toFixed(1)).toBe('2.0');
  });

  // 38.5 / baudRate seconds, and a fixed 1.75 ms above 19200 baud.
  it.each([
    [1200, 38_500 / 1200],
    [9600, 38_500 / 9600],
    [19200, 38_500 / 19200],
    [19201, 1.75],
    [38400, 1.75],
    [115200, 1.75],
  ])('[11 §2] at %i baud it is %f ms', (baudRate, expected) => {
    expect(t35Ms({ ...RTU, baudRate })).toBeCloseTo(expected, 9);
  });

  it('[11 §2] is 11 bits a character, whatever the format of the line', () => {
    const config = { ...RTU, dataBits: 7, parity: 'none', stopBits: 1 } as const;

    expect(t35Ms(config)).toBeCloseTo(38_500 / 19200, 9);
  });
});
