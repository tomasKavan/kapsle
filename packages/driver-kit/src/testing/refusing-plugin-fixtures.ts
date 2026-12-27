// A driver plugin as a third party writes it (04 §5.1a): every `@kapsle/*` import is a type, and
// all it calls or throws comes from its kit.
import type { ChannelType, DeviceType, ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import type { DriverKitLib } from '../index.js';

/** The kind of its devices; the registry of the test holds it. */
export type Switch = DeviceType<{ readonly '@': ChannelType<boolean, boolean, 'locked'> }>;

/** A `SET` of the tail `rejects`, `down`, `stalls` or `refuses` throws the error the tail is named for. */
export const refusingPlugin: Plugin<
  ModuleDescriptor<object>,
  { readonly driverKit: DriverKitLib }
> = ({ driverKit, Values }) => ({
  meta: { label: { en: 'Refusing' } },
  config: Values.struct({}),
  isConfigEqual: () => true,
  createInstance: (ctx) => ({
    configure: () => Promise.resolve(),
    start: async () => {
      const kit = driverKit.create(ctx);
      const type = await kit.resolveDeviceKind<Switch>('switch');
      const errors = {
        rejects: () => new driverKit.RejectedPayload('wrong mode'),
        down: () => new driverKit.SourceUnreachable('bus down'),
        stalls: () => new driverKit.SourceTimeout('no reply'),
        refuses: () => new driverKit.DomainRefusal('locked'),
      };
      for (const [name, error] of Object.entries(errors)) {
        kit.bindDevice(driverKit.tail(name), type, {
          '@': {
            onSet: () => {
              throw error();
            },
          },
        });
      }
      kit.attach();
    },
    drain: () => Promise.resolve(),
    stop: () => Promise.resolve(),
  }),
});
