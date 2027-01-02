import type { ClientConfig, KapsleClient } from '@kapsle/client';
import { shallowRef, type ShallowRef } from 'vue';
import { z } from 'zod';

import type { AppInstances } from '../app-instance.js';
import type { PluginList } from '../plugin-list.js';
import { createAppBackgrounds } from './app-backgrounds.js';
import { appsOf } from './apps-of.js';
import { createAccess, type Access } from './can.js';
import { conflictNotices } from './conflict-notices.js';
import { createExtensionHooks } from './extension-hooks.js';
import { createAppHosts, createExtensionHost, type AppHosts, type AppHostsDeps } from './host.js';
import { createPluginModules, type PluginModules, type PluginModulesDeps } from './load-module.js';
import { parsePluginList } from './parse-plugin-list.js';
import { readAppInstances } from './read-app-instances.js';
import type { Shell } from './shell.js';

/** The `InspectorControl` of the `inspector` extension. */
const inspectorControl = z.object({ type: z.literal('inspector'), build: z.string() });

/** The running Inspector: what the pages are drawn from. */
export interface Inspector {
  readonly plugins: PluginList;
  readonly client: KapsleClient;
  readonly modules: PluginModules;
  readonly hosts: AppHosts;
  readonly access: Access;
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
export async function startInspector(deps: StartDeps): Promise<Inspector> {
  const { shell, log, navigate, languages } = deps;
  const plugins = parsePluginList(await deps.getJson('/ui/plugins.json'));
  for (const notice of conflictNotices(plugins.conflicts)) {
    shell.notify(notice, { kind: 'host' });
  }

  const modules = createPluginModules(plugins.plugins, deps);
  const extensions = await modules.extensions();
  const session: { client?: KapsleClient } = {};
  const hooks = createExtensionHooks(extensions, {
    hostOf: ({ meta }) =>
      createExtensionHost(() => (session.client?.hello ? session.client : undefined), {
        shell,
        languages,
        log,
        label: meta.label,
      }),
    shell,
    log,
  });
  const client = deps.createClient({
    ...hooks,
    url: deps.socketUrl,
    hello: () => ({ ...hooks.hello(), client: `inspector/${deps.version}` }),
    onControl: (msg) => {
      const told = inspectorControl.safeParse(msg);
      if (told.success && told.data.build !== plugins.build) deps.reload();
      hooks.onControl(msg);
    },
    // 34 §3
    reconnect: { minMs: 1000, maxMs: 30_000 },
  });
  session.client = client;

  const access = createAccess(client);
  const hosts = createAppHosts({ client, can: access.can, shell, navigate, languages, log });
  const backgrounds = createAppBackgrounds(appsOf(plugins), { modules, hosts, shell, log });

  const instances = shallowRef<AppInstances>();
  const unsubscribe = client.subscribe('$ext.inspector.shared.apps', ({ value, error }) => {
    if (value === undefined) {
      log.warn('the app instances cannot be read', { error });
      return;
    }
    const read = readAppInstances(value, log);
    if (read === undefined) return;
    instances.value = read;
    void backgrounds.update(read);
  });

  return {
    plugins,
    client,
    modules,
    hosts,
    access,
    instances,
    stop: () => {
      unsubscribe();
      backgrounds.stop();
      access.stop();
      client.close();
    },
  };
}
