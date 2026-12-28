import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import type { DaliConfig } from './dali-config.js';
import type { DaliDeps } from './dali-deps.js';

/** The `dali` driver (18) over the given transports. */
export function createDaliPlugin(deps: DaliDeps = {}): Plugin<ModuleDescriptor<DaliConfig>> {
  return () => {
    throw new Error(`NotImplemented: the dali driver (deps: ${Object.keys(deps).join()})`);
  };
}

/** The plugin of the manifest: the real transports. */
export const daliPlugin: Plugin<ModuleDescriptor<DaliConfig>> = createDaliPlugin();
