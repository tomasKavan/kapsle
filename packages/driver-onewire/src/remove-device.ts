import type { DevicePlugin, DeviceType, MethodType } from '@kapsle/module-sdk';

import type { OnewireRemoveArgs } from './adopted-onewire-device.js';

/** The device of `CALL <driver>:remove` (16 §5.1). */
export type RemoveDevice = DeviceType<{
  readonly '@': MethodType<void, OnewireRemoveArgs>;
}>;

export const removeDevice: DevicePlugin<RemoveDevice['fields']> = ({ device, method, Values }) => {
  const Args = Values.struct({
    romId: Values.string({
      label: 'Sensor',
      ref: { type: 'onewire.candidate', filter: { adopted: true } },
    }),
  });
  return device('onewire.remove', { '@': method('mutates', Values.void, Args) });
};
