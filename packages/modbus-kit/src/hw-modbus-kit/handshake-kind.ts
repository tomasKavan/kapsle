import type { KindDefinition } from '@kapsle/module-sdk';

import type { ModbusHandshake } from './modbus-handshake.js';

function isModbusHandshake(mod: unknown): mod is ModbusHandshake {
  return (
    typeof mod === 'object' &&
    mod !== null &&
    'name' in mod &&
    typeof mod.name === 'string' &&
    'run' in mod &&
    typeof mod.run === 'function'
  );
}

/** The `modbus-handshake` kind (12 §10). Its guard throws on anything but a handshake of that id. */
export const handshakeKind: KindDefinition<ModbusHandshake> = {
  kind: 'modbus-handshake',
  meta: { label: { en: 'Modbus handshake' } },
  guard: (mod, id) => {
    if (!isModbusHandshake(mod)) {
      throw new Error(`modbus-handshake "${id}": not a valid ModbusHandshake`);
    }
    if (mod.name !== id) {
      throw new Error(`modbus-handshake "${id}": exported .name is "${mod.name}"`);
    }
    return mod;
  },
  metaOf: (handshake) => handshake.meta ?? { label: handshake.name },
};
