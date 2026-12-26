import { isDeepStrictEqual } from 'node:util';

import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import { nodeSystemHost } from './node-system-host.js';
import type { SystemConfig } from './system-config.js';
import type { SystemDeps } from './system-deps.js';
import { SystemDriver } from './system-driver.js';

/** The `system` driver (17) over the given host. */
export function createSystemPlugin(deps: SystemDeps = {}): Plugin<ModuleDescriptor<SystemConfig>> {
  return ({ Values }) => ({
    meta: { label: { en: 'System' } },
    config: Values.struct({
      log: Values.optional(
        Values.struct({
          sources: Values.array(
            Values.struct({
              id: Values.string(),
              kind: Values.string({ enumValues: ['file'] }),
              path: Values.string(),
              parse: Values.string({ enumValues: ['pino', 'none'], default: 'none' }),
            }),
          ),
        }),
      ),
    }),
    isConfigEqual: isDeepStrictEqual,
    createInstance: (ctx) => new SystemDriver(ctx, deps.host ?? nodeSystemHost),
  });
}

/** The plugin of the manifest: the real host. */
export const systemPlugin: Plugin<ModuleDescriptor<SystemConfig>> = createSystemPlugin();
