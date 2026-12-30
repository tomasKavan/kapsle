import { isDeepStrictEqual } from 'node:util';

import type { ModuleDescriptor, Plugin } from '@kapsle/module-sdk';

import type { OnewireConfig } from './onewire-config.js';
import type { OnewireDeps } from './onewire-deps.js';
import { OnewireDriver } from './onewire-driver.js';

/** The `onewire` driver (16) over the given `owserver` client. */
export function createOnewirePlugin(
  deps: OnewireDeps = {},
): Plugin<ModuleDescriptor<OnewireConfig>> {
  return ({ Values }) => {
    const Transport = Values.struct(
      {
        kind: Values.string({ enumValues: ['owserver'], default: 'owserver' }),
        host: Values.string({ label: 'Host' }),
        port: Values.uint16({ label: 'Port', min: 1, default: 4304 }),
        timeoutMs: Values.optional(Values.uint32({ label: 'Timeout', unit: 'ms', min: 1 })),
      },
      { label: 'owserver' },
    );
    const Interval = (label: string) =>
      Values.optional(
        Values.struct({
          intervalMs: Values.uint32({ label, unit: 'ms', min: 1, default: 60_000 }),
        }),
      );
    return {
      meta: { label: { en: '1-Wire' } },
      config: Values.union('source', {
        autogen: Values.struct(
          { discovery: Interval('Discovery'), scan: Interval('Scan') },
          { label: 'This box, from autogen-onewire.yaml' },
        ),
        manual: Values.struct(
          { transport: Transport, discovery: Interval('Discovery'), scan: Interval('Scan') },
          { label: 'Manual' },
        ),
      }),
      isConfigEqual: isDeepStrictEqual,
      createInstance: (ctx) => new OnewireDriver(ctx, deps),
    };
  };
}

/** The plugin of the manifest: the real `owserver` client. */
export const onewirePlugin: Plugin<ModuleDescriptor<OnewireConfig>> = createOnewirePlugin();
