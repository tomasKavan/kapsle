import type { KindDefinition } from '@kapsle/module-sdk';

import type { ModbusKindBinder } from './modbus-kind-binder.js';

/** The `modbus-binder` kind (12 §8). Its guard throws on anything but a binder of that id. */
export const binderKind: KindDefinition<ModbusKindBinder> = {
  kind: 'modbus-binder',
  meta: { label: { en: 'Modbus binder' } },
  guard: () => {
    throw new Error('NotImplemented: modbus-binder guard');
  },
  metaOf: () => {
    throw new Error('NotImplemented: modbus-binder metaOf');
  },
};
