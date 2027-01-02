import { FakeLogger } from '@kapsle/module-sdk/testing';
import type { AppHost, InspectorAppModule } from '@kapsle/ui-sdk';
import { FakeAppHost } from '@kapsle/ui-sdk/testing';
import { describe, expect, it } from 'vitest';

import type { AppInstance } from '../app-instance.js';
import { appEntry, deferred, FakeShell, flush } from '../testing/spa-fixtures.js';
import { createAppBackgrounds, type AppBackgrounds } from './app-backgrounds.js';
import type { AppEntry } from './app-entry.js';
import type { LoadedApp } from './load-module.js';

const SOLAR = appEntry('acme.solar-board', 'multi');
const METER = appEntry('acme.meter', 'single');
const LOGS = appEntry('logs', 'fixed');

const solar = (inverter: string, label = 'Roof'): AppInstance => ({
  app: SOLAR.id,
  label,
  config: { inverter, panels: [1, 2] },
});
const broken = (instance: AppInstance): AppInstance => ({
  ...instance,
  issues: [{ path: ['config', 'inverter'], code: 'required', message: { en: 'missing' } }],
});

interface World {
  readonly backgrounds: AppBackgrounds;
  readonly shell: FakeShell;
  readonly log: FakeLogger;
  /** `run <id>` and `clean <id>` of each `background`, in order. */
  readonly events: string[];
  /** What each `background` got, in order. */
  readonly started: AppHost['instance'][];
  /** The ids of the hosts that were ended. */
  readonly ended: string[];
  /** The ids of the apps that were imported. */
  readonly loaded: string[];
}

interface Options {
  readonly apps?: readonly AppEntry[];
  /** Runs in the `background` of each instance. */
  readonly onRun?: (id: string) => void;
  readonly load?: (app: AppEntry, module: InspectorAppModule) => Promise<LoadedApp>;
}

function world({ apps = [SOLAR], onRun, load }: Options = {}): World {
  const shell = new FakeShell();
  const log = new FakeLogger();
  const events: string[] = [];
  const started: AppHost['instance'][] = [];
  const ended: string[] = [];
  const loaded: string[] = [];
  const module: InspectorAppModule = {
    routes: [],
    background: ({ instance }) => {
      events.push(`run ${instance.id}`);
      started.push(instance);
      onRun?.(instance.id);
      return () => {
        events.push(`clean ${instance.id}`);
      };
    },
  };
  const backgrounds = createAppBackgrounds(apps, {
    modules: {
      app: (plugin) => {
        loaded.push(plugin.id);
        return load?.(plugin, module) ?? Promise.resolve({ ok: true, plugin, module });
      },
    },
    hosts: {
      background: (_app, instance) => ({
        host: new FakeAppHost({ instance }),
        end: () => {
          ended.push(instance.id);
        },
      }),
    },
    shell,
    log,
  });
  return { backgrounds, shell, log, events, started, ended, loaded };
}

describe('createAppBackgrounds', () => {
  it('[34-02-03 §8] it runs once per instance, each with its own id, label and config', async () => {
    const { backgrounds, started } = world({ apps: [SOLAR, METER] });
    const meter: AppInstance = { app: METER.id, label: { en: 'Meter' }, config: null };

    await backgrounds.update({ roof: solar('inv1'), yard: solar('inv2', 'Yard'), m1: meter });

    expect(started.toSorted((a, b) => a.id.localeCompare(b.id))).toEqual([
      { id: 'm1', label: { en: 'Meter' }, config: null },
      { id: 'roof', label: 'Roof', config: { inverter: 'inv1', panels: [1, 2] } },
      { id: 'yard', label: 'Yard', config: { inverter: 'inv2', panels: [1, 2] } },
    ]);
  });

  it('[34-02-03 §8] it runs once for a fixed app, which has no entry in the instances', async () => {
    const { backgrounds, started } = world({ apps: [LOGS] });

    await backgrounds.update({});
    await backgrounds.update({});

    expect(started).toEqual([{ id: 'logs', label: LOGS.meta.label, config: null }]);
  });

  it('[34-02-03 §8] an app without an instance is not imported', async () => {
    const { backgrounds, loaded } = world({ apps: [SOLAR, METER] });

    await backgrounds.update({ roof: solar('inv1') });

    expect(loaded).toEqual([SOLAR.id]);
  });

  it('[34-02-03 §12] its cleanup runs when its instance is removed; the others go on', async () => {
    const { backgrounds, events, ended } = world();
    await backgrounds.update({ roof: solar('inv1'), yard: solar('inv2') });
    events.length = 0;

    await backgrounds.update({ yard: solar('inv2') });

    expect(events).toEqual(['clean roof']);
    expect(ended).toEqual(['roof']);
  });

  it('[34-02-03 §8] an instance added later gets its own', async () => {
    const { backgrounds, events } = world();
    await backgrounds.update({ roof: solar('inv1') });

    await backgrounds.update({ roof: solar('inv1'), yard: solar('inv2') });

    expect(events).toEqual(['run roof', 'run yard']);
  });

  it('[34-02-03 §12] none runs for an instance with `issues`, and its app is not imported', async () => {
    const { backgrounds, events, loaded } = world();

    await backgrounds.update({ roof: broken(solar('inv1')) });

    expect(events).toEqual([]);
    expect(loaded).toEqual([]);
  });

  it('[34-02-03 §11] one whose instance gets `issues` is cleaned up; it runs again without them', async () => {
    const { backgrounds, events } = world();
    await backgrounds.update({ roof: solar('inv1') });

    await backgrounds.update({ roof: broken(solar('inv1')) });
    expect(events).toEqual(['run roof', 'clean roof']);

    await backgrounds.update({ roof: solar('inv1') });
    expect(events).toEqual(['run roof', 'clean roof', 'run roof']);
  });

  it('[34-02-03 §5] a changed config: cleanup, then it runs with the new one', async () => {
    const { backgrounds, events, started } = world();
    await backgrounds.update({ roof: solar('inv1'), yard: solar('inv2') });
    events.length = 0;

    await backgrounds.update({ roof: solar('inv9'), yard: solar('inv2') });

    expect(events).toEqual(['clean roof', 'run roof']);
    expect(started.at(-1)?.config).toEqual({ inverter: 'inv9', panels: [1, 2] });
  });

  it('[34 §3] the same instances again, as after a reconnect, change nothing', async () => {
    const { backgrounds, events } = world();
    await backgrounds.update({ roof: solar('inv1') });

    // equal, but not the same objects
    await backgrounds.update({ roof: solar('inv1') });

    expect(events).toEqual(['run roof']);
  });

  it('[34-02-03 §11] one that throws is logged and gives one notification; the others run', async () => {
    const failure = new Error('no inverter');
    const { backgrounds, shell, log, events } = world({
      onRun: (id) => {
        if (id === 'roof') throw failure;
      },
    });
    const instances = { roof: solar('inv1'), yard: solar('inv2') };

    await backgrounds.update(instances);
    await backgrounds.update(instances);

    expect(events).toContain('run yard');
    expect(shell.shown.notifications).toHaveLength(1);
    expect(log.entries).toEqual([expect.objectContaining({ level: 'error', err: failure })]);
  });

  it('[34-02-03 §11] an app that does not load stops no other', async () => {
    const { backgrounds, events } = world({
      apps: [SOLAR, LOGS],
      load: (plugin, module) =>
        Promise.resolve(
          plugin.id === SOLAR.id
            ? { ok: false, plugin, error: '404' }
            : { ok: true, plugin, module },
        ),
    });

    await backgrounds.update({ roof: solar('inv1') });

    expect(events).toEqual(['run logs']);
  });

  it('[34-02-03 §12] an instance removed while its app still loads leaves nothing running', async () => {
    const file = deferred<undefined>();
    const { backgrounds, events } = world({
      load: async (plugin, module) => {
        await file.promise;
        return { ok: true, plugin, module };
      },
    });

    const added = backgrounds.update({ roof: solar('inv1') });
    await flush();
    const removed = backgrounds.update({});
    file.resolve(undefined);
    await Promise.all([added, removed]);

    // not run at all, or run and cleaned up
    expect(events.filter((event) => event === 'run roof')).toHaveLength(
      events.filter((event) => event === 'clean roof').length,
    );
  });

  it('[34-02-03 §4] `stop` cleans up all', async () => {
    const { backgrounds, events, ended } = world({ apps: [SOLAR, LOGS] });
    await backgrounds.update({ roof: solar('inv1'), yard: solar('inv2') });
    events.length = 0;

    backgrounds.stop();

    expect(events.toSorted()).toEqual(['clean logs', 'clean roof', 'clean yard']);
    expect(ended.toSorted()).toEqual(['logs', 'roof', 'yard']);
  });
});
