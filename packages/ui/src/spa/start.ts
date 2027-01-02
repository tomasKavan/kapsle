import type { ClientConfig, KapsleClient } from '@kapsle/client';
import type { ShallowRef } from 'vue';

import type { AppInstances } from '../app-instance.js';
import type { PluginList } from '../plugin-list.js';
import type { AppHosts, AppHostsDeps } from './host.js';
import type { PluginModules, PluginModulesDeps } from './load-module.js';
import type { Shell } from './shell.js';

/** The running Inspector: what the pages are drawn from. */
export interface Inspector {
  readonly plugins: PluginList;
  readonly client: KapsleClient;
  readonly modules: PluginModules;
  readonly hosts: AppHosts;
  /** `$ext.inspector.shared.apps`, followed. `undefined` until it came; `{}` when it is `null`. */
  readonly instances: Readonly<ShallowRef<AppInstances | undefined>>;
  /** Cleans up every `background` and closes the session. */
  stop(): void;
}

/** What the start needs of the browser. */
export interface StartDeps
  extends Omit<PluginModulesDeps, 'shell'>, Pick<AppHostsDeps, 'navigate' | 'languages'> {
  /** GET of a URL path: the parsed JSON body. Rejects when there is none. */
  getJson(url: string): Promise<unknown>;
  createClient(cfg: ClientConfig): KapsleClient;
  /** The WS API of this page (34 §3). */
  readonly socketUrl: string;
  /** Of `@kapsle/ui`; the hello has `client: 'inspector/<version>'`. */
  readonly version: string;
  /** Loads the page again. */
  reload(): void;
  readonly shell: Shell;
}

/**
 * Starts the Inspector in the order of 34-02-03 §8. Resolves once the client is made, without
 * waiting for the connection: the instances and the backgrounds come after it.
 *
 * @throws when `plugins.json` cannot be loaded or has a wrong shape
 */
export function startInspector(deps: StartDeps): Promise<Inspector> {
  return Promise.reject(new Error(`NotImplemented: startInspector ${deps.version}`));
}
