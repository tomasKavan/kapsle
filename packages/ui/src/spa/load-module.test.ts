import { FakeLogger } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';
import { computed } from 'vue';

import type { PluginEntry } from '../plugin-list.js';
import {
  appEntry,
  deferred,
  FakeModules,
  FakeShell,
  flush,
  moduleUrl,
  pluginFor,
  stylesUrl,
} from '../testing/spa-fixtures.js';
import { createPluginModules, type LoadedApp, type PluginModules } from './load-module.js';

const SOLAR = appEntry('acme.solar-board');
const DALI = pluginFor('acme.dali-view', { kind: 'inspector-driver', for: 'dali' });
const GENERIC = pluginFor('generic', { kind: 'inspector-driver', for: '*' });
const AUTH_DRIVER_FORM = pluginFor('acme.auth-driver-form', {
  kind: 'inspector-config',
  for: 'auth',
  forKind: 'driver',
});
const AUTH_EXTENSION_FORM = pluginFor('acme.auth-extension-form', {
  kind: 'inspector-config',
  for: 'auth',
  forKind: 'ws-extension',
});
const L10N = pluginFor('acme.l10n', { kind: 'inspector-extension', for: 'l10n' });
const AUTH = pluginFor('acme.auth', { kind: 'inspector-extension', for: 'auth' });

const component = (): Promise<object> => Promise.resolve({});
const VIEW = { routes: [{ path: '', component }] };
const FORM = { component };
const HOOKS = { hello: (): void => undefined };
/** An extension with one setting. */
const withSetting = (label: unknown): unknown => {
  const type = { type: 'primitive', format: 'string' };
  const setting = { key: 'lang', label, type, default: 'en', apply: () => undefined };
  return { slots: { settings: [setting] } };
};

interface World {
  readonly files: FakeModules;
  readonly shell: FakeShell;
  readonly modules: PluginModules;
}

function load(...plugins: readonly PluginEntry[]): World {
  const files = new FakeModules();
  const shell = new FakeShell();
  const modules = createPluginModules(plugins, {
    importModule: files.importModule,
    loadStyles: files.loadStyles,
    shell,
    log: new FakeLogger(),
  });
  return { files, shell, modules };
}

function errorOf(loaded: LoadedApp): string {
  if (loaded.ok) throw new Error('it loaded');
  return loaded.error;
}

describe('createPluginModules: the shape of a module', () => {
  it('[34-02-03 §4] an app', async () => {
    const { files, shell, modules } = load(SOLAR);
    files.exports(SOLAR.id, VIEW);

    await expect(modules.app(SOLAR)).resolves.toEqual({ ok: true, plugin: SOLAR, module: VIEW });
    expect(shell.shown.notifications).toEqual([]);
  });

  it('[34-02-03 §4] a driver view', async () => {
    const { files, shell, modules } = load(DALI);
    files.exports(DALI.id, VIEW);

    await expect(modules.driver('dali')).resolves.toEqual({ plugin: DALI, module: VIEW });
    expect(shell.shown.notifications).toEqual([]);
  });

  it('[34-02-03 §4] a config editor', async () => {
    const { files, shell, modules } = load(AUTH_DRIVER_FORM);
    files.exports(AUTH_DRIVER_FORM.id, FORM);

    await expect(modules.config({ for: 'auth', forKind: 'driver' })).resolves.toEqual({
      plugin: AUTH_DRIVER_FORM,
      module: FORM,
    });
    expect(shell.shown.notifications).toEqual([]);
  });

  it('[34-02-03 §4] an extension', async () => {
    const { files, shell, modules } = load(L10N);
    files.exports(L10N.id, HOOKS);

    await expect(modules.extensions()).resolves.toEqual([{ plugin: L10N, module: HOOKS }]);
    expect(shell.shown.notifications).toEqual([]);
  });

  it('[34-02-03 §4] an extension with a setting', async () => {
    const { files, shell, modules } = load(L10N);
    files.exports(L10N.id, withSetting({ en: 'Language', cs: 'Jazyk' }));

    await expect(modules.extensions()).resolves.toHaveLength(1);
    expect(shell.shown.notifications).toEqual([]);
  });

  const NO_ROUTES: readonly [string, unknown][] = [
    ['no default export', undefined],
    ['no routes', {}],
    ['routes that are no list', { routes: 'history' }],
    ['a route without a component', { routes: [{ path: '' }] }],
    ['a background that is no function', { ...VIEW, background: true }],
  ];

  it.each(NO_ROUTES)('[34-02-03 §11] an app with %s is marked failed', async (_name, value) => {
    const { files, modules } = load(SOLAR);
    files.exports(SOLAR.id, value);

    const loaded = await modules.app(SOLAR);

    expect(loaded).toMatchObject({ ok: false, plugin: SOLAR });
    expect(errorOf(loaded)).not.toBe('');
  });

  it.each(NO_ROUTES)('[34-02-03 §11] a driver view with %s is not used', async (_name, value) => {
    const { files, shell, modules } = load(DALI);
    files.exports(DALI.id, value);

    await expect(modules.driver('dali')).resolves.toBeUndefined();
    expect(shell.shown.notifications).toHaveLength(1);
  });

  it.each<[string, unknown]>([
    ['no default export', undefined],
    ['no component', {}],
    ['a component that is no function', { component: {} }],
  ])('[34-02-03 §11] a config editor with %s is not used', async (_name, value) => {
    const { files, shell, modules } = load(AUTH_DRIVER_FORM);
    files.exports(AUTH_DRIVER_FORM.id, value);

    await expect(modules.config({ for: 'auth', forKind: 'driver' })).resolves.toBeUndefined();
    expect(shell.shown.notifications).toHaveLength(1);
  });

  it.each<[string, unknown]>([
    ['no default export', undefined],
    ['a hook that is no function', { hello: { lang: 'cs' } }],
    ['a setting whose label has no `en`', withSetting({ cs: 'Jazyk' })],
  ])('[34-02-03 §11] an extension with %s is not used', async (_name, value) => {
    const { files, shell, modules } = load(L10N, AUTH);
    files.exports(L10N.id, value);
    files.exports(AUTH.id, HOOKS);

    await expect(modules.extensions()).resolves.toEqual([{ plugin: AUTH, module: HOOKS }]);
    expect(shell.shown.notifications).toHaveLength(1);
  });
});

describe('createPluginModules: imports', () => {
  it('[34-02-03 §8] nothing is imported before it is asked for', async () => {
    const { files } = load(SOLAR, DALI, AUTH_DRIVER_FORM, L10N);
    await flush();

    expect(files.imported).toEqual([]);
    expect(files.styles).toEqual([]);
  });

  it('[34-02-03 §8] a module comes with its styles, and only itself', async () => {
    const { files, modules } = load(SOLAR, DALI);
    files.exports(SOLAR.id, VIEW);

    await modules.app(SOLAR);

    expect(files.imported).toEqual([moduleUrl(SOLAR.id)]);
    expect(files.styles).toEqual([stylesUrl(SOLAR.id)]);
  });

  it('[34-02-03 §8] it is imported once, also when it is asked for twice at once', async () => {
    const { files, modules } = load(SOLAR);
    const file = deferred<unknown>();
    files.answers(SOLAR.id, () => file.promise);

    const both = Promise.all([modules.app(SOLAR), modules.app(SOLAR)]);
    await flush();
    file.resolve({ default: VIEW });
    const [first, second] = await both;
    const later = await modules.app(SOLAR);

    expect([first.ok, second.ok, later.ok]).toEqual([true, true, true]);
    expect(files.imported).toEqual([moduleUrl(SOLAR.id)]);
    expect(files.styles).toEqual([stylesUrl(SOLAR.id)]);
  });
});

describe('createPluginModules: failures', () => {
  it('[34-02-03 §11] a driver view that does not import falls back to the one for `*`, with one notice', async () => {
    const { files, shell, modules } = load(DALI, GENERIC);
    files.answers(DALI.id, () => Promise.reject(new Error('404')));
    files.exports(GENERIC.id, VIEW);

    const both = await Promise.all([modules.driver('dali'), modules.driver('dali')]);
    const later = await modules.driver('dali');

    for (const view of [...both, later]) expect(view).toEqual({ plugin: GENERIC, module: VIEW });
    expect(shell.shown.notifications).toHaveLength(1);
  });

  it('[34-02-03 §3] a driver type without a view of its own has the one for `*`, without a notice', async () => {
    const { files, shell, modules } = load(DALI, GENERIC);
    files.exports(DALI.id, VIEW);
    files.exports(GENERIC.id, VIEW);

    await expect(modules.driver('modbus-io')).resolves.toEqual({ plugin: GENERIC, module: VIEW });
    expect(files.imported).toEqual([moduleUrl(GENERIC.id)]);
    expect(shell.shown.notifications).toEqual([]);
  });

  it('[34-02-03 §11] a config editor that does not import leaves the generic form, with one notice', async () => {
    const { files, shell, modules } = load(AUTH_DRIVER_FORM);
    files.answers(AUTH_DRIVER_FORM.id, () => Promise.reject(new Error('404')));
    const target = { for: 'auth', forKind: 'driver' } as const;

    await expect(modules.config(target)).resolves.toBeUndefined();
    await expect(modules.config(target)).resolves.toBeUndefined();
    expect(shell.shown.notifications).toHaveLength(1);
  });

  it('[34-02-03 §3] a config editor is chosen by the id and the kind of it', async () => {
    const { files, shell, modules } = load(AUTH_DRIVER_FORM, AUTH_EXTENSION_FORM);
    files.exports(AUTH_DRIVER_FORM.id, FORM);
    files.exports(AUTH_EXTENSION_FORM.id, FORM);

    await expect(modules.config({ for: 'auth', forKind: 'ws-extension' })).resolves.toMatchObject({
      plugin: AUTH_EXTENSION_FORM,
    });
    await expect(modules.config({ for: 'auth', forKind: 'driver' })).resolves.toMatchObject({
      plugin: AUTH_DRIVER_FORM,
    });
    await expect(modules.config({ for: 'auth', forKind: 'api' })).resolves.toBeUndefined();
    expect(shell.shown.notifications).toEqual([]);
  });

  it('[34-02-03 §11] an app that does not import is marked failed, with the error and the package', async () => {
    const { files, modules } = load(SOLAR);
    files.answers(SOLAR.id, () => Promise.reject(new Error('no board today')));

    const loaded = await modules.app(SOLAR);

    expect(errorOf(loaded)).toContain('no board today');
    expect(loaded.plugin.package).toBe('@acme/acme.solar-board');
  });

  it('[34-02-03 §11] `failedApps` has each app that failed, and who shows it follows', async () => {
    const METER = appEntry('acme.meter');
    const STATUS = appEntry('acme.status');
    const { files, modules } = load(SOLAR, METER, STATUS);
    files.answers(SOLAR.id, () => Promise.reject(new Error('404')));
    files.exports(METER.id, {});
    files.exports(STATUS.id, VIEW);
    const failed = computed(() => [...modules.failedApps.value].toSorted());
    expect(failed.value).toEqual([]);

    await modules.app(STATUS);
    expect(failed.value).toEqual([]);
    await modules.app(SOLAR);
    expect(failed.value).toEqual([SOLAR.id]);
    await modules.app(METER);
    expect(failed.value).toEqual([METER.id, SOLAR.id]);
  });
});
