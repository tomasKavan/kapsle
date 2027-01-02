import type { AppInstances } from '../app-instance.js';
import type { AppEntry } from './app-entry.js';
import type { AppHosts } from './host.js';
import type { PluginModules } from './load-module.js';
import type { Shell } from './shell.js';
import type { SpaLog } from './spa-log.js';

/**
 * Keeps one `background` running for each app instance without `issues`, and one for each `fixed`
 * app (34-02-03 §8). One that throws is logged and gives one notification; the others run.
 */
export interface AppBackgrounds {
  /**
   * Starts the new instances, cleans up the ones that are gone, and does both for a changed one; an
   * equal one goes on. Resolves when that is done. Never rejects.
   */
  update(instances: AppInstances): Promise<void>;
  /** Cleans up all. */
  stop(): void;
}

export interface AppBackgroundsDeps {
  readonly modules: Pick<PluginModules, 'app'>;
  readonly hosts: Pick<AppHosts, 'background'>;
  readonly shell: Pick<Shell, 'notify'>;
  readonly log: SpaLog;
}

export function createAppBackgrounds(
  apps: readonly AppEntry[],
  deps: AppBackgroundsDeps,
): AppBackgrounds {
  throw new Error(`NotImplemented: createAppBackgrounds of ${String(apps.length)}, ${typeof deps}`);
}
