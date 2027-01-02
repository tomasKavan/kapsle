import type {
  InspectorAppModule,
  InspectorConfigModule,
  InspectorDriverModule,
  InspectorExtensionModule,
} from '@kapsle/ui-sdk';

import type { PluginEntry, PluginList, Target } from '../plugin-list.js';
import type { AppEntry } from './app-entry.js';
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

export function createPluginModules(
  plugins: PluginList['plugins'],
  deps: PluginModulesDeps,
): PluginModules {
  throw new Error(
    `NotImplemented: createPluginModules of ${String(plugins.length)}, ${typeof deps}`,
  );
}
