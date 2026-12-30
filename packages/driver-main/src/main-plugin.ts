import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import type { MainConfig } from './main-config.js';
import { MainDriver } from './main-driver.js';

/** The `main` driver (03 §2). */
export const mainPlugin: Plugin<ModuleDescriptor<MainConfig>> = ({ Values }) => ({
  meta: { label: { en: 'Main' } },
  config: Values.struct({}),
  isConfigEqual: () => true,
  createInstance: (ctx) => new MainDriver(ctx),
});
