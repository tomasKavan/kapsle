import type { KindDefinition } from './kind-definition.js';
import { isModuleDescriptor, type ModuleDescriptor } from './module-descriptor.js';

/** The `driver` kind (02 §6). Its guard throws on anything but a `ModuleDescriptor`. */
export const driverKind: KindDefinition<ModuleDescriptor<unknown>> = {
  kind: 'driver',
  meta: { label: { en: 'Driver' } },
  guard: (mod, id) => {
    if (!isModuleDescriptor(mod)) throw new Error(`driver "${id}": not a valid ModuleDescriptor`);
    return mod;
  },
};

/** The `api` kind (02 §6). Its guard throws on anything but a `ModuleDescriptor`. */
export const apiKind: KindDefinition<ModuleDescriptor<unknown>> = {
  kind: 'api',
  meta: { label: { en: 'API' } },
  guard: (mod, id) => {
    if (!isModuleDescriptor(mod)) throw new Error(`api "${id}": not a valid ModuleDescriptor`);
    return mod;
  },
};
