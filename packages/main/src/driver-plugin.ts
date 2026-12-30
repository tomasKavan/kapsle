import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import type { DriverPluginKit } from './driver-plugin-kit.js';

/** The factory of a `driver` plugin (04 §5.1a). */
export type DriverPlugin<C> = Plugin<ModuleDescriptor<C>, DriverPluginKit>;
