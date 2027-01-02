import type {
  InspectorAppModule,
  InspectorConfigModule,
  InspectorDriverModule,
  InspectorExtensionModule,
} from '@kapsle/ui-sdk';
import { shallowRef, type ShallowRef } from 'vue';
import { z } from 'zod';

import type { PluginEntry, PluginList, Target } from '../plugin-list.js';
import type { AppEntry } from './app-entry.js';
import { errorText } from './error-text.js';
import { failureNotice } from './failure-notice.js';
import { moduleShapes } from './module-shapes.js';
import type { Shell } from './shell.js';
import type { SpaLog } from './spa-log.js';

/** A module and the plugin it came from, whose id is in the keys of its data (34-02-03 §10). */
export interface LoadedModule<M> {
  readonly plugin: PluginEntry;
  readonly module: M;
}

/** An app that failed keeps its menu item and shows `error` and the package (34-02-03 §11). */
export type LoadedApp =
  | { readonly ok: true; readonly plugin: AppEntry; readonly module: InspectorAppModule }
  | { readonly ok: false; readonly plugin: AppEntry; readonly error: string };

/** What an `inspector-config` is for. */
export type ConfigTarget = Omit<Extract<Target, { readonly kind: 'inspector-config' }>, 'kind'>;

/**
 * The browser modules of `plugins.json`. Each is imported with its styles on first use, and once,
 * also when it is asked for twice at once. Its shape is checked then (34-02-03 §4, §8). Nothing
 * here rejects.
 */
export interface PluginModules {
  /** The ids of the apps that failed so far. A failure makes a new set. */
  readonly failedApps: Readonly<ShallowRef<ReadonlySet<string>>>;
  app(plugin: AppEntry): Promise<LoadedApp>;
  /**
   * The view of a driver type: of the plugin for it, else of the one for `*`. One that fails gives
   * one notice and falls back to `*`. `undefined` when that is missing or fails too.
   */
  driver(driverTypeName: string): Promise<LoadedModule<InspectorDriverModule> | undefined>;
  /** `undefined`: use the generic form of Config. A plugin that fails gives one notice. */
  config(target: ConfigTarget): Promise<LoadedModule<InspectorConfigModule> | undefined>;
  /** Every `inspector-extension` that loads. Each one that fails gives one notice. */
  extensions(): Promise<readonly LoadedModule<InspectorExtensionModule>[]>;
}

export interface PluginModulesDeps {
  /** `import()` of a URL path: the namespace object of the module. */
  importModule(url: string): Promise<unknown>;
  /** Resolves when the CSS file is applied. */
  loadStyles(url: string): Promise<void>;
  readonly shell: Pick<Shell, 'notify'>;
  readonly log: SpaLog;
}

type Loaded<M> =
  { readonly ok: true; readonly module: M } | { readonly ok: false; readonly error: unknown };

/** `load` once for each plugin; who asks later gets the same promise. */
function oncePerPlugin<P extends PluginEntry, R>(
  load: (plugin: P) => Promise<R>,
): (plugin: P) => Promise<R> {
  const loads = new Map<string, Promise<R>>();
  return (plugin) => {
    const started = loads.get(plugin.id) ?? load(plugin);
    loads.set(plugin.id, started);
    return started;
  };
}

export function createPluginModules(
  plugins: PluginList['plugins'],
  deps: PluginModulesDeps,
): PluginModules {
  const { shell, log } = deps;

  /** A module works without its CSS, so a file that fails is only logged. */
  const applyStyles = async (plugin: PluginEntry, url: string): Promise<void> => {
    try {
      await deps.loadStyles(url);
    } catch (error) {
      log.error('the styles of a plugin failed', error, { plugin: plugin.id, url });
    }
  };

  const load = async <M>(plugin: PluginEntry, shape: z.ZodType<M>): Promise<Loaded<M>> => {
    const fields = { plugin: plugin.id, package: plugin.package };
    try {
      const [namespace] = await Promise.all([
        deps.importModule(plugin.module),
        ...(plugin.styles ?? []).map((url) => applyStyles(plugin, url)),
      ]);
      const parsed = z.object({ default: shape }).safeParse(namespace);
      if (parsed.success) return { ok: true, module: parsed.data.default };
      const error = new Error(`wrong export: ${z.prettifyError(parsed.error)}`);
      log.error('a plugin has a wrong export', error, fields);
      return { ok: false, error };
    } catch (error) {
      log.error('a plugin did not import', error, fields);
      return { ok: false, error };
    }
  };

  /** One that fails gives one notice and is `undefined`. */
  const loadOrNotice = <M>(
    shape: z.ZodType<M>,
  ): ((plugin: PluginEntry) => Promise<LoadedModule<M> | undefined>) =>
    oncePerPlugin(async (plugin) => {
      const loaded = await load(plugin, shape);
      if (loaded.ok) return { plugin, module: loaded.module };
      shell.notify(failureNotice(plugin, loaded.error), { kind: 'host' });
      return undefined;
    });

  const failedApps = shallowRef<ReadonlySet<string>>(new Set());
  const loadApp = oncePerPlugin(async (plugin: AppEntry): Promise<LoadedApp> => {
    const loaded = await load(plugin, moduleShapes.app);
    if (loaded.ok) return { ok: true, plugin, module: loaded.module };
    failedApps.value = new Set([...failedApps.value, plugin.id]);
    return { ok: false, plugin, error: errorText(loaded.error) };
  });
  const loadDriver = loadOrNotice(moduleShapes.driver);
  const loadConfig = loadOrNotice(moduleShapes.config);
  const loadExtension = loadOrNotice(moduleShapes.extension);

  const driverFor = (target: string): PluginEntry | undefined =>
    plugins.find((plugin) => plugin.kind === 'inspector-driver' && plugin.for === target);

  return {
    failedApps,
    app: loadApp,
    driver: async (driverTypeName) => {
      const own = driverFor(driverTypeName);
      const view = own === undefined ? undefined : await loadDriver(own);
      if (view !== undefined) return view;
      const generic = driverFor('*');
      return generic === undefined ? undefined : loadDriver(generic);
    },
    config: async (target) => {
      const own = plugins.find(
        (plugin) =>
          plugin.kind === 'inspector-config' &&
          plugin.for === target.for &&
          plugin.forKind === target.forKind,
      );
      return own === undefined ? undefined : loadConfig(own);
    },
    extensions: async () => {
      const all = plugins.filter(({ kind }) => kind === 'inspector-extension');
      const loaded = await Promise.all(all.map(loadExtension));
      return loaded.filter((extension) => extension !== undefined);
    },
  };
}
