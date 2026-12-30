import type { LineTransport } from '@kapsle/line-kit';
import type { ModbusTransport } from '@kapsle/modbus-kit';
import type {
  CallOutcome,
  ChannelType,
  Clock,
  Configurable,
  Deadline,
  DeviceType,
  Logger,
  MethodType,
  ReadingType,
  ValueType,
} from '@kapsle/module-sdk';
import { describe, expectTypeOf, it } from 'vitest';

import type {
  DALI_COMMISSIONING,
  DALI_RAW,
  DaliBusHealthCodec,
  DaliGear,
  DaliGroup,
  DaliLevelSetCodec,
} from './index.js';
import type {
  DaliAddress,
  DaliAnswer,
  DaliBusExceptionKind,
  DaliBusHealth,
  DaliBusTransaction,
  DaliController,
  DaliControllerFactory,
  DaliFrame,
  DaliPriority,
  DaliQuery,
  DaliSendOptions,
  DaliStatusBits,
  DiscoverResult,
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

  it('[18 §3] DaliBusExceptionKind', () => {
    expectTypeOf<DaliBusExceptionKind>().toEqualTypeOf<
      'bus-collision-unresolved' | 'buffer-full' | 'controller-error'
    >();
  });

  it('[18 §3] DaliBusHealth', () => {
    expectTypeOf<keyof DaliBusHealth>().toEqualTypeOf<'state' | 'detail' | 'lastGoodAt'>();
    expectTypeOf<DaliBusHealth['state']>().toEqualTypeOf<
      'unknown' | 'probing' | 'online' | 'degraded' | 'offline'
    >();
    expectTypeOf<DaliBusHealth['detail']>().toEqualTypeOf<
      | 'short-circuit'
      | 'mains-voltage'
      | 'unsuitable-power-supply'
      | 'buffer-full'
      | 'checksum-error'
      | 'invalid-command'
      | undefined
    >();
    expectTypeOf<DaliBusHealth['lastGoodAt']>().toEqualTypeOf<Date | null>();
  });

  it('[18 §3] DaliSendOptions', () => {
    expectTypeOf<DaliSendOptions>().toEqualTypeOf<{
      readonly deadline?: Deadline;
      readonly priority?: DaliPriority;
      readonly more?: boolean;
    }>();
    expectTypeOf<DaliPriority>().toEqualTypeOf<'commissioning' | 'set' | 'poll'>();
  });

  it('[18 §3] DaliController', () => {
    expectTypeOf<keyof DaliController>().toEqualTypeOf<
      'open' | 'close' | 'send' | 'queue' | 'onTraffic' | 'health' | 'onHealth'
    >();
    expectTypeOf<DaliController['open']>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<DaliController['close']>().toEqualTypeOf<() => Promise<void>>();
    expectTypeOf<DaliController['send']>().toEqualTypeOf<
      (
        frame: DaliFrame,
        opts?: DaliSendOptions,
      ) => Promise<CallOutcome<DaliBusTransaction, DaliBusExceptionKind>>
    >();
    expectTypeOf<DaliController['queue']>().toEqualTypeOf<
      { readonly depth: number; readonly priorities?: boolean } | undefined
    >();
    expectTypeOf<DaliController['onTraffic']>().toEqualTypeOf<
      (cb: (t: DaliBusTransaction) => void) => void
    >();
    expectTypeOf<DaliController['health']>().toEqualTypeOf<() => DaliBusHealth>();
    expectTypeOf<DaliController['onHealth']>().toEqualTypeOf<
      (cb: (h: DaliBusHealth) => void) => void
    >();
  });

  it('[18 §8] DALI_RAW is `dali.raw`: send, traffic and health', () => {
    expectTypeOf<typeof DALI_RAW>().toEqualTypeOf<
      DeviceType<{
        readonly send: MethodType<DaliBusTransaction, DaliFrame, DaliBusExceptionKind>;
        readonly traffic: ReadingType<DaliBusTransaction>;
        readonly health: ReadingType<DaliBusHealth>;
      }>
    >();
  });

  it('[18 §8] DaliBusHealthCodec is typed DaliBusHealth', () => {
    expectTypeOf<typeof DaliBusHealthCodec>().toEqualTypeOf<ValueType<DaliBusHealth>>();
  });

  it('[18 §9.1] the fields of `dali.gear`, `groups` aside', () => {
    type Fields = (typeof DaliGear)['fields'];
    type Setting = ChannelType<number, number, DaliBusExceptionKind>;

    expectTypeOf<Exclude<keyof Fields, 'groups'>>().toEqualTypeOf<
      | '@'
      | 'fadeTime'
      | 'fadeRate'
      | 'minLevel'
      | 'maxLevel'
      | 'powerOnLevel'
      | 'systemFailureLevel'
      | 'status'
      | 'dimming'
      | 'up'
      | 'down'
      | 'stop'
    >();
    expectTypeOf<Fields['@']>().toEqualTypeOf<
      ChannelType<
        { readonly intensity: number },
        { readonly intensity: number; readonly instant: boolean },
        DaliBusExceptionKind
      >
    >();
    expectTypeOf<Fields['fadeTime']>().toEqualTypeOf<Setting>();
    expectTypeOf<Fields['systemFailureLevel']>().toEqualTypeOf<Setting>();
    expectTypeOf<Fields['status']>().toEqualTypeOf<ReadingType<DaliStatusBits>>();
    expectTypeOf<Fields['dimming']>().toEqualTypeOf<ReadingType<string>>();
    expectTypeOf<Fields['up']>().toEqualTypeOf<MethodType<void>>();
    expectTypeOf<Fields['down']>().toEqualTypeOf<MethodType<void>>();
    expectTypeOf<Fields['stop']>().toEqualTypeOf<MethodType<void>>();
  });

  it('[18 §9.4] `dali.group`: no `groups` or `status`, the limits are readings', () => {
    type Fields = (typeof DaliGroup)['fields'];
    type Gear = (typeof DaliGear)['fields'];

    expectTypeOf<keyof Fields>().toEqualTypeOf<Exclude<keyof Gear, 'groups' | 'status'>>();
    expectTypeOf<Fields['minLevel']>().toEqualTypeOf<ReadingType<number>>();
    expectTypeOf<Fields['maxLevel']>().toEqualTypeOf<ReadingType<number>>();
    expectTypeOf<Fields['@']>().toEqualTypeOf<Gear['@']>();
    expectTypeOf<Fields['fadeTime']>().toEqualTypeOf<Gear['fadeTime']>();
    expectTypeOf<Fields['powerOnLevel']>().toEqualTypeOf<Gear['powerOnLevel']>();
  });

  it('[18 §9.1] `groups` of `dali.gear` is a channel of group numbers', () => {
    expectTypeOf<(typeof DaliGear)['fields']['groups']>().toEqualTypeOf<
      ChannelType<readonly number[], readonly number[], DaliBusExceptionKind>
    >();
  });

  it('[18 §9.1] DaliLevelSetCodec is the level and `instant`', () => {
    expectTypeOf<typeof DaliLevelSetCodec>().toEqualTypeOf<
      ValueType<{ readonly intensity: number; readonly instant: boolean }>
    >();
  });

  it('[18 §11] `commissioning` has `saveDevice` and `removeGear`, `busIndex` first', () => {
    type Fields = (typeof DALI_COMMISSIONING)['fields'];

    expectTypeOf<Fields['saveDevice']>().toExtend<
      MethodType<
        void,
        {
          readonly busIndex: number;
          readonly shortAddr: number;
          readonly label: string | undefined;
        }
      >
    >();
    expectTypeOf<Fields['removeGear']>().toExtend<
      MethodType<void, { readonly busIndex: number; readonly shortAddr: number }>
    >();
  });

  it('[18 §11] discovery and addressing methods of `commissioning`, `busIndex` first', () => {
    type Fields = (typeof DALI_COMMISSIONING)['fields'];
    type Bus = { readonly busIndex: number };
    type Address = { readonly busIndex: number; readonly addr: number };

    expectTypeOf<Fields['discoverNextDevice']>().toEqualTypeOf<
      MethodType<DiscoverResult, Bus, DaliBusExceptionKind>
    >();
    expectTypeOf<Fields['setShortAddress']>().toEqualTypeOf<
      MethodType<void, Address, DaliBusExceptionKind | 'no-device' | 'verify-failed'>
    >();
    expectTypeOf<Fields['freeShortAddress']>().toEqualTypeOf<
      MethodType<void, Address, DaliBusExceptionKind>
    >();
    expectTypeOf<Fields['freeAllShortAddresses']>().toEqualTypeOf<
      MethodType<void, Bus, DaliBusExceptionKind>
    >();
  });

  it('[18 §11] DiscoverResult', () => {
    expectTypeOf<DiscoverResult>().toEqualTypeOf<
      { readonly outcome: 'found'; readonly randomAddress: number } | { readonly outcome: 'none' }
    >();
  });

  it('[18 §3] DaliControllerFactory is a Configurable with the three controller members', () => {
    type Factory = DaliControllerFactory<{ unit: number }>;

    expectTypeOf<Factory>().toExtend<Configurable<{ unit: number }>>();
    expectTypeOf<keyof Factory>().toEqualTypeOf<
      keyof Configurable<{ unit: number }> | 'ctrlKind' | 'acceptsTransport' | 'create'
    >();
    expectTypeOf<Factory['ctrlKind']>().toEqualTypeOf<string>();
    expectTypeOf<Factory['acceptsTransport']>().toEqualTypeOf<readonly ('line' | 'modbus')[]>();
    expectTypeOf<Factory['create']>().toEqualTypeOf<
      (
        transport: LineTransport | ModbusTransport,
        config: { unit: number },
        deps: { clock: Clock; log: Logger },
      ) => ReadonlyMap<number, DaliController>
    >();
  });
});
