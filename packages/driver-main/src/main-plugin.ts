import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import type { MainConfig } from './main-config.js';
import { MainDriver, type MainDriverDeps } from './main-driver.js';

/** The plugin of the `main` driver; only a test passes `deps` (basics/03 §1.1.6). */
export const createMainPlugin =
  (deps: MainDriverDeps = {}): Plugin<ModuleDescriptor<MainConfig>> =>
  ({ Values }) => ({
    meta: { label: { en: 'Main' } },
    config: Values.struct({}),
    isConfigEqual: () => true,
    createInstance: (ctx) => new MainDriver(ctx, deps),
  });

/** The `main` driver (03 §2). */
export const mainPlugin: Plugin<ModuleDescriptor<MainConfig>> = createMainPlugin();
