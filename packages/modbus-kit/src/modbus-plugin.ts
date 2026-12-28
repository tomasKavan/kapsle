import { isDeepStrictEqual } from 'node:util';

import { driverKit } from '@kapsle/driver-kit';
import { driverId } from '@kapsle/module-sdk';
import type { CoreKit, ModuleDescriptor, Plugin, ValueType } from '@kapsle/module-sdk';

import { createModbusTransport } from './create-modbus-transport.js';
import { createHwModbusKit } from './hw-modbus-kit/create-hw-modbus-kit.js';
import type { ModbusDriverConfig } from './modbus-driver-config.js';
import { ModbusDriver } from './modbus-driver.js';
import type { ModbusLib } from './modbus-lib.js';
import type { ModbusTransportConfig } from './modbus-transport-config.js';

/** The config of 11 §4 as a schema. */
function configType(Values: CoreKit['Values']): ValueType<ModbusDriverConfig> {
  const atLeastOne = () => Values.optional(Values.uint32({ min: 1 }));
  const tuning = () => ({
    timeoutMs: atLeastOne(),
    maxFailures: atLeastOne(),
    probeMs: atLeastOne(),
  });
  // The form of an instance id (02 §7), so `declaredLinks` can't throw.
  const id = () => Values.string({ pattern: '[A-Za-z0-9_-]+' });
  const transport = Values.union('kind', {
    'modbus-tcp': Values.struct({ host: Values.string(), port: Values.uint16(), ...tuning() }),
    'modbus-rtu': Values.struct({
      path: Values.string(),
      baudRate: Values.uint32({ min: 1 }),
      dataBits: Values.optional(Values.uint8({ enumValues: [7, 8] })),
      stopBits: Values.optional(Values.uint8({ enumValues: [1, 2] })),
      parity: Values.optional(Values.string({ enumValues: ['none', 'even', 'odd'] })),
      ...tuning(),
    }),
    'modbus-relay': Values.struct({ driverId: id() }),
    'modbus-remote': Values.struct({
      url: Values.string(),
      driverId: id(),
      timeoutMs: atLeastOne(),
    }),
  });
  const { schema, codec } = Values.struct({ transport });

  // A decoded struct types an absent member as `undefined`; the config type has no such key.
  const tuned = (t: {
    readonly timeoutMs: number | undefined;
    readonly maxFailures: number | undefined;
    readonly probeMs: number | undefined;
  }) => ({
    ...(t.timeoutMs !== undefined && { timeoutMs: t.timeoutMs }),
    ...(t.maxFailures !== undefined && { maxFailures: t.maxFailures }),
    ...(t.probeMs !== undefined && { probeMs: t.probeMs }),
  });
  const transportOf = (t: ReturnType<typeof transport.codec.decode>): ModbusTransportConfig => {
    switch (t.kind) {
      case 'modbus-tcp':
        return { kind: t.kind, host: t.host, port: t.port, ...tuned(t) };
      case 'modbus-rtu': {
        const { dataBits, stopBits, parity } = t;
        return {
          kind: t.kind,
          path: t.path,
          baudRate: t.baudRate,
          ...((dataBits === 7 || dataBits === 8) && { dataBits }),
          ...((stopBits === 1 || stopBits === 2) && { stopBits }),
          ...((parity === 'none' || parity === 'even' || parity === 'odd') && { parity }),
          ...tuned(t),
        };
      }
      case 'modbus-relay':
        return { kind: t.kind, driverId: t.driverId };
      case 'modbus-remote':
        return {
          kind: t.kind,
          url: t.url,
          driverId: t.driverId,
          ...(t.timeoutMs !== undefined && { timeoutMs: t.timeoutMs }),
        };
    }
  };

  return {
    schema,
    codec: {
      decode: (wire) => ({ transport: transportOf(codec.decode(wire).transport) }),
      // Strings and numbers only: the wire form is the value itself.
      encode: (config) => Values.json().codec.encode(config),
      validate: (wire) => codec.validate(wire),
    },
  };
}

const modbus: ModbusLib = { createModbusTransport, createHwModbusKit };

/** `serial:<path>` or `tcp:<host>:<port>` (02 §9); a relay or a remote takes nothing. */
function resources(transport: ModbusTransportConfig): readonly string[] {
  switch (transport.kind) {
    case 'modbus-tcp':
      return [`tcp:${transport.host}:${String(transport.port)}`];
    case 'modbus-rtu':
      return [`serial:${transport.path}`];
    case 'modbus-relay':
    case 'modbus-remote':
      return [];
  }
}

/** The `modbus-kit` driver (11 §6). */
export const modbusPlugin: Plugin<ModuleDescriptor<ModbusDriverConfig>> = ({ Values }) => ({
  meta: { label: { en: 'Modbus' } },
  config: configType(Values),
  declaredLinks: ({ transport }) => ({
    drivers: transport.kind === 'modbus-relay' ? [driverId(transport.driverId)] : [],
  }),
  declaredResources: ({ transport }) => resources(transport),
  isConfigEqual: (prev, next) => isDeepStrictEqual(prev.transport, next.transport),
  createInstance: (ctx) => new ModbusDriver(ctx, driverKit.create(ctx), modbus),
});
