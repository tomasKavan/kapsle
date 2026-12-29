import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import type { OnewireConfig } from './onewire-config.js';
import type { OnewireDeps } from './onewire-deps.js';

/** The `onewire` driver (16) over the given `owserver` client. */
export function createOnewirePlugin(
  deps: OnewireDeps = {},
): Plugin<ModuleDescriptor<OnewireConfig>> {
  return () => {
    throw new Error(`NotImplemented: createOnewirePlugin(${Object.keys(deps).join()})`);
  };
}

/** The plugin of the manifest: the real `owserver` client. */
export const onewirePlugin: Plugin<ModuleDescriptor<OnewireConfig>> = createOnewirePlugin();
