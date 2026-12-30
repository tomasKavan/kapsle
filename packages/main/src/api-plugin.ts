import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import type { ApiPluginKit } from './api-plugin-kit.js';

/** The factory of an `api` plugin (04 §5.1a). */
export type ApiPlugin<C> = Plugin<ModuleDescriptor<C>, ApiPluginKit>;
