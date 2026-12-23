import type { KindDefinition } from './kind-definition.js';
import type { ModuleDescriptor } from './module-descriptor.js';

/** The `driver` kind (02 §6). Its guard throws on anything but a `ModuleDescriptor`. */
export const driverKind: KindDefinition<ModuleDescriptor<unknown>> = {
  kind: 'driver',
  meta: { label: { en: 'Driver' } },
  guard: () => {
    throw new Error('NotImplemented');
  },
};

/** The `api` kind (02 §6). Its guard throws on anything but a `ModuleDescriptor`. */
export const apiKind: KindDefinition<ModuleDescriptor<unknown>> = {
  kind: 'api',
  meta: { label: { en: 'API' } },
  guard: () => {
    throw new Error('NotImplemented');
  },
};
