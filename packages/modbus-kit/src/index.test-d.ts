import type { CallOutcome, Deadline } from '@kapsle/module-sdk';
import { describe, expectTypeOf, it } from 'vitest';

import type {
  ModbusExceptionKind,
  ModbusHealth,
  ModbusRequestBase,
  ModbusTransport,
  ModbusTransportConfig,
} from './index.js';
import type { FakeModbusTransport } from './testing/index.js';

type Args<M extends Exclude<keyof ModbusTransport, 'open' | 'close' | 'health'>> = Parameters<
  ModbusTransport[M]
>[0];
type Result<M extends keyof ModbusTransport> = ReturnType<ModbusTransport[M]>;
type Outcome<R> = Promise<CallOutcome<R, ModbusExceptionKind>>;
type Config<K extends ModbusTransportConfig['kind']> = Extract<ModbusTransportConfig, { kind: K }>;

describe('modbus-kit: types', () => {
  it('[11 §4] ModbusRequestBase', () => {
    expectTypeOf<keyof ModbusRequestBase>().toEqualTypeOf<'unitId' | 'address' | 'deadline'>();
    expectTypeOf<ModbusRequestBase['unitId']>().toEqualTypeOf<number>();
    expectTypeOf<ModbusRequestBase['address']>().toEqualTypeOf<number>();
    expectTypeOf<ModbusRequestBase['deadline']>().toEqualTypeOf<Deadline | undefined>();
    expectTypeOf<{ unitId: number; address: number }>().toExtend<ModbusRequestBase>();
  });

  it('[11 §4] ModbusTransport: the methods', () => {
    expectTypeOf<keyof ModbusTransport>().toEqualTypeOf<
      | 'open'
      | 'close'
      | 'readCoils'
      | 'readDiscreteInputs'
      | 'readHoldingRegisters'
      | 'readInputRegisters'
      | 'writeSingleCoil'
      | 'writeSingleRegister'
      | 'writeMultipleCoils'
      | 'writeMultipleRegisters'
      | 'updateRegister'
      | 'health'
    >();
    expectTypeOf<Result<'open'>>().toEqualTypeOf<Promise<void>>();
    expectTypeOf<Result<'close'>>().toEqualTypeOf<Promise<void>>();
    type HealthArgs = Parameters<ModbusTransport['health']>;
    expectTypeOf<HealthArgs[0]>().toEqualTypeOf<number | undefined>();
    expectTypeOf<HealthArgs['length']>().toEqualTypeOf<0 | 1>();
    expectTypeOf<Result<'health'>>().toEqualTypeOf<ModbusHealth>();
  });

  it('[11 §4] ModbusTransport: the args of the reads', () => {
    type Read = ModbusRequestBase & { count: number };
    expectTypeOf<Read>().toExtend<Args<'readCoils'>>();
    expectTypeOf<Args<'readCoils'>>().toExtend<Read>();
    expectTypeOf<keyof Args<'readCoils'>>().toEqualTypeOf<keyof Read>();
    expectTypeOf<Args<'readDiscreteInputs'>>().toEqualTypeOf<Args<'readCoils'>>();
    expectTypeOf<Args<'readHoldingRegisters'>>().toEqualTypeOf<Args<'readCoils'>>();
    expectTypeOf<Args<'readInputRegisters'>>().toEqualTypeOf<Args<'readCoils'>>();
  });

  it('[11 §4] ModbusTransport: the args of the writes', () => {
    expectTypeOf<Args<'writeSingleCoil'>['value']>().toEqualTypeOf<boolean>();
    expectTypeOf<Args<'writeSingleRegister'>['value']>().toEqualTypeOf<number>();
    expectTypeOf<Args<'writeMultipleCoils'>['values']>().toEqualTypeOf<boolean[]>();
    expectTypeOf<Args<'writeMultipleRegisters'>['values']>().toEqualTypeOf<number[]>();
    expectTypeOf<Args<'updateRegister'>['mask']>().toEqualTypeOf<number>();
    expectTypeOf<Args<'updateRegister'>['value']>().toEqualTypeOf<number>();
    expectTypeOf<keyof Args<'writeSingleCoil'>>().toEqualTypeOf<
      keyof ModbusRequestBase | 'value'
    >();
    expectTypeOf<keyof Args<'writeMultipleRegisters'>>().toEqualTypeOf<
      keyof ModbusRequestBase | 'values'
    >();
    expectTypeOf<keyof Args<'updateRegister'>>().toEqualTypeOf<
      keyof ModbusRequestBase | 'mask' | 'value'
    >();
  });

  it('[11 §4] ModbusTransport: the outcomes', () => {
    expectTypeOf<Result<'readCoils'>>().toEqualTypeOf<Outcome<boolean[]>>();
    expectTypeOf<Result<'readDiscreteInputs'>>().toEqualTypeOf<Outcome<boolean[]>>();
    expectTypeOf<Result<'readHoldingRegisters'>>().toEqualTypeOf<Outcome<number[]>>();
    expectTypeOf<Result<'readInputRegisters'>>().toEqualTypeOf<Outcome<number[]>>();
    expectTypeOf<Result<'writeSingleCoil'>>().toEqualTypeOf<Outcome<boolean>>();
    expectTypeOf<Result<'writeSingleRegister'>>().toEqualTypeOf<Outcome<number>>();
    expectTypeOf<Result<'writeMultipleCoils'>>().toEqualTypeOf<Outcome<void>>();
    expectTypeOf<Result<'writeMultipleRegisters'>>().toEqualTypeOf<Outcome<void>>();
    expectTypeOf<Result<'updateRegister'>>().toEqualTypeOf<Outcome<number>>();
  });

  it('[11 §4] ModbusTransportConfig: four kinds', () => {
    expectTypeOf<ModbusTransportConfig['kind']>().toEqualTypeOf<
      'modbus-tcp' | 'modbus-rtu' | 'modbus-relay' | 'modbus-remote'
    >();
    expectTypeOf<keyof Config<'modbus-tcp'>>().toEqualTypeOf<
      'kind' | 'host' | 'port' | 'timeoutMs' | 'maxFailures' | 'probeMs'
    >();
    expectTypeOf<keyof Config<'modbus-rtu'>>().toEqualTypeOf<
      | 'kind'
      | 'path'
      | 'baudRate'
      | 'dataBits'
      | 'stopBits'
      | 'parity'
      | 'timeoutMs'
      | 'maxFailures'
      | 'probeMs'
    >();
    expectTypeOf<Config<'modbus-rtu'>['dataBits']>().toEqualTypeOf<7 | 8 | undefined>();
    expectTypeOf<Config<'modbus-rtu'>['stopBits']>().toEqualTypeOf<1 | 2 | undefined>();
    expectTypeOf<Config<'modbus-rtu'>['parity']>().toEqualTypeOf<
      'none' | 'even' | 'odd' | undefined
    >();
  });

  it('[11 §4] ModbusTransportConfig: no maxFailures or probeMs on relay or remote', () => {
    expectTypeOf<keyof Config<'modbus-relay'>>().toEqualTypeOf<'kind' | 'driverId'>();
    expectTypeOf<keyof Config<'modbus-remote'>>().toEqualTypeOf<
      'kind' | 'url' | 'driverId' | 'timeoutMs'
    >();
    expectTypeOf<ModbusTransportConfig>().toExtend<object>();
    const relay: ModbusTransportConfig = {
      kind: 'modbus-relay',
      driverId: 'rs485-1',
      // @ts-expect-error -- the breaker is the wire owner's
      maxFailures: 1,
    };
    const remote: ModbusTransportConfig = {
      kind: 'modbus-remote',
      url: 'wss://plc1/api',
      driverId: 'rs485-1',
      // @ts-expect-error -- the breaker is the wire owner's
      probeMs: 1,
    };
    expectTypeOf([relay, remote]).toBeArray();
  });

  it('[11 §4] ModbusHealth: the five states and fields', () => {
    expectTypeOf<keyof ModbusHealth>().toEqualTypeOf<
      'state' | 'consecutiveFailures' | 'lastSuccessAt'
    >();
    expectTypeOf<ModbusHealth['state']>().toEqualTypeOf<
      'unknown' | 'probing' | 'online' | 'degraded' | 'offline'
    >();
    expectTypeOf<ModbusHealth['consecutiveFailures']>().toEqualTypeOf<number>();
    expectTypeOf<ModbusHealth['lastSuccessAt']>().toEqualTypeOf<Date | null>();
  });

  it('[11 §5] ModbusExceptionKind', () => {
    expectTypeOf<ModbusExceptionKind>().toEqualTypeOf<
      | 'illegal-function'
      | 'illegal-data-address'
      | 'illegal-data-value'
      | 'slave-device-failure'
      | 'acknowledge'
      | 'slave-device-busy'
      | 'negative-acknowledge'
      | 'memory-parity-error'
      | 'gateway-path-unavailable'
      | 'gateway-target-device-failed-to-respond'
      | 'unknown-exception'
    >();
  });

  it('[11 §9.1] FakeModbusTransport implements ModbusTransport', () => {
    expectTypeOf<FakeModbusTransport>().toExtend<ModbusTransport>();
  });
});
