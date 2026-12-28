import { describe, expectTypeOf, it } from 'vitest';

import type {
  DaliAddress,
  DaliAnswer,
  DaliBusTransaction,
  DaliFrame,
  DaliQuery,
  DaliStatusBits,
} from './index.js';

describe('driver-dali: types', () => {
  it('[18 §5] DaliAddress', () => {
    expectTypeOf<DaliAddress>().toEqualTypeOf<
      | { readonly kind: 'short'; readonly address: number }
      | { readonly kind: 'group'; readonly group: number }
      | { readonly kind: 'broadcast' }
    >();
  });

  it('[18 §5] DaliFrame', () => {
    expectTypeOf<DaliFrame>().toEqualTypeOf<{
      readonly addressByte: number;
      readonly dataByte: number;
      readonly sendTwice: boolean;
    }>();
  });

  it('[18 §5] DaliAnswer', () => {
    expectTypeOf<DaliAnswer>().toEqualTypeOf<{
      readonly garbled: boolean;
      readonly value?: number;
    }>();
  });

  it('[18 §5] DaliBusTransaction', () => {
    expectTypeOf<DaliBusTransaction>().toEqualTypeOf<{
      readonly forward: DaliFrame;
      readonly backward?: DaliAnswer;
      readonly origin: 'self' | 'other' | 'unknown';
      readonly observedAt: Date;
    }>();
  });

  it('[18 §5.2] DaliQuery', () => {
    expectTypeOf<keyof DaliQuery<string>>().toEqualTypeOf<'frame' | 'decode'>();
    expectTypeOf<DaliQuery<string>['frame']>().toEqualTypeOf<DaliFrame>();
    expectTypeOf<DaliQuery<string>['decode']>().toEqualTypeOf<
      (a: DaliAnswer | undefined) => string
    >();
  });

  it('[18 §5.2] DaliStatusBits has the eight bits, each a boolean', () => {
    expectTypeOf<keyof DaliStatusBits>().toEqualTypeOf<
      | 'controlGearFailure'
      | 'lampFailure'
      | 'lampPowerOn'
      | 'limitError'
      | 'fadeRunning'
      | 'resetState'
      | 'missingShortAddress'
      | 'powerCycleSeen'
    >();
    expectTypeOf<DaliStatusBits[keyof DaliStatusBits]>().toEqualTypeOf<boolean>();
  });
});
