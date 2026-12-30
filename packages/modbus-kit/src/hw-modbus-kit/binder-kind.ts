import type { KindDefinition } from '@kapsle/module-sdk';

import type { ModbusKindBinder } from './modbus-kind-binder.js';

function isModbusKindBinder(mod: unknown): mod is ModbusKindBinder {
  return (
    typeof mod === 'object' &&
    mod !== null &&
    'kind' in mod &&
    typeof mod.kind === 'string' &&
    'bind' in mod &&
    typeof mod.bind === 'function'
  );
}

/** The `modbus-binder` kind (12 §8). Its guard throws on anything but a binder of that id. */
export const binderKind: KindDefinition<ModbusKindBinder> = {
  kind: 'modbus-binder',
  meta: { label: { en: 'Modbus binder' } },
  guard: (mod, id) => {
    if (!isModbusKindBinder(mod)) {
      throw new Error(`modbus-binder "${id}": not a valid ModbusKindBinder`);
    }
    if (mod.kind !== id) throw new Error(`modbus-binder "${id}": exported .kind is "${mod.kind}"`);
    return mod;
  },
  metaOf: (binder) => binder.meta ?? { label: binder.kind },
};
