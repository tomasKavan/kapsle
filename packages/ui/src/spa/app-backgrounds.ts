import type { AppHost } from '@kapsle/ui-sdk';

import type { AppInstances } from '../app-instance.js';
import type { AppEntry } from './app-entry.js';
import { failureNotice } from './failure-notice.js';
import type { AppHosts } from './host.js';
import { isEqualValue } from './is-equal-value.js';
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

interface Wanted {
  readonly app: AppEntry;
  readonly instance: AppHost['instance'];
}

/** The `background` of one instance, from the import of its app to its cleanup. */
interface Running {
  readonly instance: AppHost['instance'];
  /** Resolves once it runs, or will not. */
  readonly started: Promise<void>;
  stop(): void;
}

/** By app and instance: an instance may have the id of a `fixed` app. */
function wantedOf(apps: readonly AppEntry[], instances: AppInstances): ReadonlyMap<string, Wanted> {
  const wanted = new Map<string, Wanted>();
  const want = (app: AppEntry, instance: Wanted['instance']): void => {
    wanted.set(JSON.stringify([app.id, instance.id]), { app, instance });
  };
  for (const app of apps) {
    if (app.app.instances === 'fixed') {
      want(app, { id: app.id, label: app.meta.label, config: null });
    }
  }
  for (const [id, { app: appId, label, config, issues }] of Object.entries(instances)) {
    const app = apps.find((it) => it.id === appId && it.app.instances !== 'fixed');
    if (app !== undefined && issues === undefined) want(app, { id, label, config });
  }
  return wanted;
}

export function createAppBackgrounds(
  apps: readonly AppEntry[],
  { modules, hosts, shell, log }: AppBackgroundsDeps,
): AppBackgrounds {
  const running = new Map<string, Running>();

  const start = ({ app, instance }: Wanted): Running => {
    const fields = { app: app.id, instance: instance.id };
    let isStopped = false;
    let cleanUp = (): void => undefined;

    const run = async (): Promise<void> => {
      const loaded = await modules.app(app);
      // the instance may be gone by the time its app is imported
      if (isStopped || !loaded.ok || loaded.module.background === undefined) return;
      const scoped = hosts.background(app, instance);
      try {
        const own = loaded.module.background(scoped.host);
        cleanUp = () => {
          try {
            own?.();
          } catch (error) {
            log.error('the cleanup of a background threw', error, fields);
          }
          scoped.end();
        };
      } catch (error) {
        scoped.end();
        log.error('a background threw', error, fields);
        shell.notify(failureNotice(app, error));
      }
    };

    return {
      instance,
      started: run(),
      stop: () => {
        isStopped = true;
        cleanUp();
      },
    };
  };

  const stopAll = (keys: readonly string[]): void => {
    for (const key of keys) {
      running.get(key)?.stop();
      running.delete(key);
    }
  };

  return {
    async update(instances) {
      const wanted = wantedOf(apps, instances);
      const outdated = [...running].filter(
        ([key, { instance }]) => !isEqualValue(instance, wanted.get(key)?.instance),
      );
      stopAll(outdated.map(([key]) => key));
      for (const [key, it] of wanted) {
        if (!running.has(key)) running.set(key, start(it));
      }
      await Promise.all([...running.values()].map(({ started }) => started));
    },
    stop() {
      stopAll([...running.keys()]);
    },
  };
}
