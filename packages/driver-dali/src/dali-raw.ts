import {
  createKit,
  type DevicePlugin,
  type DeviceType,
  type MethodType,
  type ReadingType,
} from '@kapsle/module-sdk';

import { DALI_BUS_EXCEPTION_KINDS, type DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import { DaliBusHealthCodec, type DaliBusHealth } from './dali-bus-health.js';
import {
  DaliBusTransactionCodec,
  DaliFrameCodec,
  type DaliBusTransaction,
  type DaliFrame,
} from './frame-model.js';

/** The type of `DALI_RAW`. */
export type DaliRaw = DeviceType<{
  readonly send: MethodType<DaliBusTransaction, DaliFrame, DaliBusExceptionKind>;
  /** GET: the last transaction observed. */
  readonly traffic: ReadingType<DaliBusTransaction>;
  readonly health: ReadingType<DaliBusHealth>;
}>;

const { device, method, reading } = createKit('device');

/** `dali.raw`: raw access to one bus, bound at `bus.<i>.raw` (18 §8). */
export const DALI_RAW: DaliRaw = device('dali.raw', {
  send: method('mutates', DaliBusTransactionCodec, DaliFrameCodec, {
    errorKinds: DALI_BUS_EXCEPTION_KINDS,
  }),
  traffic: reading(DaliBusTransactionCodec, { subscribe: true }),
  health: reading(DaliBusHealthCodec, { subscribe: true }),
});

/** The `device` plugin the manifest names. */
export const daliRawDevice: DevicePlugin<DaliRaw['fields']> = () => DALI_RAW;
