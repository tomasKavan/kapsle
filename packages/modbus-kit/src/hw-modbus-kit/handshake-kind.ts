import type { KindDefinition } from '@kapsle/module-sdk';

import type { ModbusHandshake } from './modbus-handshake.js';

/** The `modbus-handshake` kind (12 §10). Its guard throws on anything but a handshake of that id. */
export const handshakeKind: KindDefinition<ModbusHandshake> = {
  kind: 'modbus-handshake',
  meta: { label: { en: 'Modbus handshake' } },
  guard: () => {
    throw new Error('NotImplemented: modbus-handshake guard');
  },
  metaOf: () => {
    throw new Error('NotImplemented: modbus-handshake metaOf');
  },
};
