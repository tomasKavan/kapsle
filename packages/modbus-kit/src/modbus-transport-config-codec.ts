import { Values, type ValueType } from '@kapsle/module-sdk';

import type { ModbusTransportConfig } from './modbus-transport-config.js';

const atLeastOne = () => Values.optional(Values.uint32({ min: 1 }));
const tuning = () => ({
  timeoutMs: atLeastOne(),
  maxFailures: atLeastOne(),
  probeMs: atLeastOne(),
});
// The form of an instance id (02 §7), so `declaredLinks` can't throw.
const id = () => Values.string({ pattern: '[A-Za-z0-9_-]+' });

const wireType = Values.union('kind', {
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

// A decoded struct types an absent member as `undefined`; the config type has no such key.
function tuned(t: {
  readonly timeoutMs: number | undefined;
  readonly maxFailures: number | undefined;
  readonly probeMs: number | undefined;
}) {
  return {
    ...(t.timeoutMs !== undefined && { timeoutMs: t.timeoutMs }),
    ...(t.maxFailures !== undefined && { maxFailures: t.maxFailures }),
    ...(t.probeMs !== undefined && { probeMs: t.probeMs }),
  };
}

function transportOf(t: ReturnType<typeof wireType.codec.decode>): ModbusTransportConfig {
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
}

/** Wire form of a `ModbusTransportConfig` (11 §4), for the config of a driver that takes one. */
export const ModbusTransportConfigCodec: ValueType<ModbusTransportConfig> = {
  schema: wireType.schema,
  codec: {
    validate: (wire) => wireType.codec.validate(wire),
    decode: (wire) => transportOf(wireType.codec.decode(wire)),
    // Strings and numbers only: the wire form is the value itself.
    encode: (config) => Values.json().codec.encode(config),
  },
};
