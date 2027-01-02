import type { ClientConfig, Value } from '@kapsle/client';
import type { ExtensionHost, InspectorExtensionModule } from '@kapsle/ui-sdk';

import { failureNotice } from './failure-notice.js';
import type { LoadedModule } from './load-module.js';
import type { Shell } from './shell.js';
import type { SpaLog } from './spa-log.js';

export interface ExtensionHooksDeps {
  readonly host: ExtensionHost;
  readonly shell: Pick<Shell, 'notify'>;
  readonly log: SpaLog;
}

/** The hooks of every extension as one (34-02-03 §4). One that throws stops no other. */
export type ExtensionHooks = Required<Pick<ClientConfig, 'hello' | 'onControl' | 'onClose'>> &
  Pick<ClientConfig, 'proof'>;

export function createExtensionHooks(
  extensions: readonly LoadedModule<InspectorExtensionModule>[],
  { host, shell, log }: ExtensionHooksDeps,
): ExtensionHooks {
  /** The ids of those whose `hello` threw: each reconnect sends a hello again. */
  const noticed = new Set<string>();

  const each = (hook: string, run: (module: InspectorExtensionModule) => void): void => {
    for (const { plugin, module } of extensions) {
      try {
        run(module);
      } catch (error) {
        log.error(`an extension threw in ${hook}`, error, { plugin: plugin.id });
      }
    }
  };

  const hooks: ExtensionHooks = {
    hello: () => {
      const keys: Record<string, Value> = {};
      for (const { plugin, module } of extensions) {
        // its own first: what it added before it threw is dropped
        const own: Record<string, Value> = {};
        try {
          module.hello?.(own);
          Object.assign(keys, own);
        } catch (error) {
          log.error('an extension threw in hello', error, { plugin: plugin.id });
          if (!noticed.has(plugin.id)) shell.notify(failureNotice(plugin, error));
          noticed.add(plugin.id);
        }
      }
      return keys;
    },
    onControl: (msg) => {
      each('onControl', (module) => module.onControl?.(msg, host));
    },
    onClose: (code) => {
      each('onClose', (module) => module.onClose?.(code, host));
    },
  };

  const proving = extensions.find(({ module }) => module.proof !== undefined)?.module;
  const proof = proving?.proof?.bind(proving);
  return proof === undefined ? hooks : { ...hooks, proof: (need) => proof(need, host) };
}
