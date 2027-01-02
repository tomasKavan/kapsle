import type { ClientConfig, Value } from '@kapsle/client';
import type { ExtensionHost, InspectorExtensionModule } from '@kapsle/ui-sdk';

import type { PluginEntry } from '../plugin-list.js';
import { failureNotice } from './failure-notice.js';
import type { LoadedModule } from './load-module.js';
import type { Shell } from './shell.js';
import type { SpaLog } from './spa-log.js';

export interface ExtensionHooksDeps {
  /** The host of one extension. Called once for each. */
  readonly hostOf: (plugin: PluginEntry) => ExtensionHost;
  readonly shell: Pick<Shell, 'notify'>;
  readonly log: SpaLog;
}

/** The hooks of every extension as one (34-02-03 §4). One that throws stops no other. */
export type ExtensionHooks = Required<Pick<ClientConfig, 'hello' | 'onControl' | 'onClose'>> &
  Pick<ClientConfig, 'proof'>;

export function createExtensionHooks(
  loaded: readonly LoadedModule<InspectorExtensionModule>[],
  { hostOf, shell, log }: ExtensionHooksDeps,
): ExtensionHooks {
  const extensions = loaded.map(({ plugin, module }) => ({ plugin, module, host: hostOf(plugin) }));
  /** The ids of those whose `hello` threw: each reconnect sends a hello again. */
  const noticed = new Set<string>();

  const each = (
    hook: string,
    run: (module: InspectorExtensionModule, host: ExtensionHost) => void,
  ): void => {
    for (const { plugin, module, host } of extensions) {
      try {
        run(module, host);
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
          if (!noticed.has(plugin.id)) shell.notify(failureNotice(plugin, error), { kind: 'host' });
          noticed.add(plugin.id);
        }
      }
      return keys;
    },
    onControl: (msg) => {
      each('onControl', (module, host) => module.onControl?.(msg, host));
    },
    onClose: (code) => {
      each('onClose', (module, host) => module.onClose?.(code, host));
    },
  };

  const proving = extensions.find(({ module }) => module.proof !== undefined);
  const proof = proving?.module.proof?.bind(proving.module);
  if (proving === undefined || proof === undefined) return hooks;
  return { ...hooks, proof: (need) => proof(need, proving.host) };
}
