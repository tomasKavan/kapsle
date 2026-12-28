import type { Value } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import {
  DaliBusTransactionCodec,
  DaliFrameCodec,
  type DaliAnswer,
  type DaliBusTransaction,
  type DaliFrame,
} from './index.js';

/** A wire value that arrives as a copy, not as the object that was encoded. */
const overWire = (wire: Value): Value => structuredClone(wire);

describe('driver-dali: codecs', () => {
  const forward: DaliFrame = { addressByte: 0xff, dataByte: 0x20, sendTwice: true };

  const cases: readonly (readonly [
    string,
    DaliAnswer | undefined,
    DaliBusTransaction['origin'],
  ])[] = [
    ['no backward', undefined, 'self'],
    ['garbled', { garbled: true }, 'other'],
    ['value', { garbled: false, value: 0 }, 'unknown'],
  ];

  it.each(cases)('[18 §5] round-trip: %s', (_name, backward, origin) => {
    const transaction: DaliBusTransaction = {
      forward,
      ...(backward && { backward }),
      origin,
      observedAt: new Date('2026-01-02T03:04:05.678Z'),
    };

    const frameWire = overWire(DaliFrameCodec.codec.encode(forward));
    expect(DaliFrameCodec.codec.validate(frameWire)).toBe(true);
    expect(DaliFrameCodec.codec.decode(frameWire)).toEqual(forward);

    const wire = overWire(DaliBusTransactionCodec.codec.encode(transaction));
    expect(DaliBusTransactionCodec.codec.validate(wire)).toBe(true);
    expect(DaliBusTransactionCodec.codec.decode(wire)).toEqual(transaction);
  });
});
