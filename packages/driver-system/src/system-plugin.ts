import { isDeepStrictEqual } from 'node:util';

import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import { DAEMON_SOURCE_ID } from './log-sources.js';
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
    // 17 §7.1: the id of the built-in source is taken.
    rules: (config) =>
      (config.log?.sources ?? []).flatMap(({ id }, index) =>
        id === DAEMON_SOURCE_ID
          ? [
              {
                path: ['log', 'sources', index, 'id'],
                code: 'rule' as const,
                rule: 'reserved-source-id',
                message: { en: `The id ${DAEMON_SOURCE_ID} is taken by the daemon's own log` },
              },
            ]
          : [],
      ),
    isConfigEqual: isDeepStrictEqual,
    createInstance: (ctx) => new SystemDriver(ctx, deps.host ?? nodeSystemHost),
  });
}

/** The plugin of the manifest: the real host. */
export const systemPlugin: Plugin<ModuleDescriptor<SystemConfig>> = createSystemPlugin();
