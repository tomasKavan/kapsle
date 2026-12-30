import type { DevicePlugin, DeviceType, MethodType } from '@kapsle/module-sdk';

import type { OnewireStoreArgs } from './adopted-onewire-device.js';

/** The device of `CALL <driver>:store` (16 §5.1). */
export type StoreDevice = DeviceType<{
  readonly '@': MethodType<void, OnewireStoreArgs>;
}>;

export const storeDevice: DevicePlugin<StoreDevice['fields']> = ({ device, method, Values }) => {
  const Args = Values.struct({
    romId: Values.string({
      label: 'Sensor',
      ref: { type: 'onewire.candidate', filter: { resolved: true } },
    }),
    label: Values.optional(Values.string({ label: 'Label' })),
    endpoints: Values.optional(
      Values.record(
        Values.struct({
          enabled: Values.optional(Values.bool()),
          scanFactor: Values.optional(Values.uint16({ min: 1 })),
        }),
      ),
    ),
  });
  return device('onewire.store', { '@': method('mutates', Values.void, Args) });
};
