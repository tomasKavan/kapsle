import { Values, type ValueType } from '@kapsle/module-sdk';

import type { LineTransportConfig } from './line-transport-config.js';

const wireType = Values.union('kind', {
  serial: Values.struct({
    path: Values.string(),
    baudRate: Values.uint32({ min: 1 }),
    dataBits: Values.optional(Values.uint8({ enumValues: [7, 8] })),
    stopBits: Values.optional(Values.uint8({ enumValues: [1, 2] })),
    parity: Values.optional(Values.string({ enumValues: ['none', 'even', 'odd'] })),
  }),
  tcp: Values.struct({ host: Values.string(), port: Values.uint16() }),
});

/** Wire form of a `LineTransportConfig`, for the config of a driver that takes a line. */
export const LineTransportConfigCodec: ValueType<LineTransportConfig> = {
  schema: wireType.schema,
  codec: {
    validate: (wire) => wireType.codec.validate(wire),
    decode: (wire) => {
      const line = wireType.codec.decode(wire);
      if (line.kind === 'tcp') return { kind: line.kind, host: line.host, port: line.port };
      const { dataBits, stopBits, parity } = line;
      // A decoded struct types an absent member as `undefined`; the config type has no such key.
      return {
        kind: line.kind,
        path: line.path,
        baudRate: line.baudRate,
        ...((dataBits === 7 || dataBits === 8) && { dataBits }),
        ...((stopBits === 1 || stopBits === 2) && { stopBits }),
        ...((parity === 'none' || parity === 'even' || parity === 'odd') && { parity }),
      };
    },
    // Strings and numbers only: the wire form is the value itself.
    encode: (config) => Values.json().codec.encode(config),
  },
};
