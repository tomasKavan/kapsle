import type { ResolvedBlock } from '@kapsle/hw-definitions';
import { describe, expect, it } from 'vitest';

import { nominalReadMs } from './nominal-read-ms.js';

const RTU = { kind: 'modbus-rtu', path: '/dev/fake', baudRate: 19200 } as const;

/** 11 §4: bytes × bits of a character / baudRate. */
const wireMs = (bytes: number, bits: number, baudRate: number): number =>
  (bytes * bits * 1000) / baudRate;

const block = (type: ResolvedBlock['type'], count: number) => ({ type, count });

describe('[15 §5] the nominal time of a block read', () => {
  it('[15 §5] 10 holding registers at 19200 baud, 8N1 are 17.2 ms', () => {
    const nominal = nominalReadMs(RTU, block('holdingReg', 10));

    expect(nominal).toBeCloseTo(wireMs(8 + 25, 10, 19200), 9);
    expect(nominal.toFixed(1)).toBe('17.2');
  });

  it.each([1, 10, 125])('[15 §5] %i input registers cost as holding registers do', (count) => {
    const expected = wireMs(8 + 5 + 2 * count, 10, 19200);

    expect(nominalReadMs(RTU, block('inputReg', count))).toBeCloseTo(expected, 9);
    expect(nominalReadMs(RTU, block('holdingReg', count))).toBeCloseTo(expected, 9);
  });

  // The reply packs 8 bits to a byte; a started byte counts as a whole one.
  it.each(
    (['coil', 'discreteInput'] as const).flatMap((type) =>
      (
        [
          [1, 1],
          [8, 1],
          [9, 2],
          [16, 2],
          [17, 3],
          [2000, 250],
        ] as const
      ).map(([count, dataBytes]) => [type, count, dataBytes] as const),
    ),
  )('[15 §5] a %s block of %i has %i data bytes in its reply', (type, count, dataBytes) => {
    expect(nominalReadMs(RTU, block(type, count))).toBeCloseTo(
      wireMs(8 + 5 + dataBytes, 10, 19200),
      9,
    );
  });
});

describe('[11 §4] the nominal time', () => {
  const registers = block('holdingReg', 10);

  it.each([9600, 19200, 115200])('[11 §4] follows the baud rate, %i', (baudRate) => {
    expect(nominalReadMs({ ...RTU, baudRate }, registers)).toBeCloseTo(wireMs(33, 10, baudRate), 9);
  });

  it.each([
    [7, 'none', 1, 9],
    [8, 'none', 2, 11],
    [8, 'odd', 1, 11],
    [7, 'even', 1, 10],
    [8, 'even', 2, 12],
  ] as const)(
    '[11 §4] %i data bits, parity %s, %i stop bits are %i bits a character',
    (dataBits, parity, stopBits, bits) => {
      const config = { ...RTU, dataBits, parity, stopBits };

      expect(nominalReadMs(config, registers)).toBeCloseTo(wireMs(33, bits, 19200), 9);
    },
  );

  it('[11 §4] the defaults are 8 data bits, parity `none` and 1 stop bit', () => {
    const spelled = { ...RTU, dataBits: 8, parity: 'none', stopBits: 1 } as const;

    expect(nominalReadMs(RTU, registers)).toBe(nominalReadMs(spelled, registers));
  });

  it.each([1, 5000])('[11 §4] `timeoutMs` %i does not change it', (timeoutMs) => {
    expect(nominalReadMs({ ...RTU, timeoutMs }, registers)).toBeCloseTo(wireMs(33, 10, 19200), 9);
  });
});
