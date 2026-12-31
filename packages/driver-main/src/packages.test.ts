import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { deviceRegistry, member, read } from './testing/main-fixtures.js';
import {
  block,
  bootPackages,
  createPackagesFixture,
  kind,
  lastEmitted,
  named,
  packages,
  plugin,
  pluginBlock,
  pluginOf,
  type PackagesFixture,
} from './testing/packages-fixtures.js';

const HOST = '@kapsle/module-sdk';

let fx: PackagesFixture;
beforeEach(async () => {
  fx = await createPackagesFixture();
});
afterEach(() => fx.dispose());

/** Publishes 1.0.0 of each and makes them the running generation. */
async function running(kapsleOf: Readonly<Record<string, unknown>>): Promise<void> {
  const names = Object.keys(kapsleOf);
  for (const name of names) fx.publish(name, '1.0.0', { kapsle: kapsleOf[name] });
  await fx.generation(
    'current',
    names.map((name) => `${name}@1.0.0`),
  );
}

describe('packages: the list', () => {
  it('[03 §2.3] shows the packages of the built-in, system and user root', async () => {
    await fx.addToRoot('system', '@sys/kapsle-s', { kapsle: pluginBlock('sys') });
    fx.publish('@acme/kapsle-x', '1.4.2', { kapsle: pluginBlock('acme') });
    await fx.generation('current', ['@acme/kapsle-x@1.4.2']);

    const reading = await packages(await bootPackages(fx));

    expect(reading.list).toHaveLength(3);
    for (const [name, version, source] of [
      [HOST, '1.0.0', 'builtin'],
      ['@sys/kapsle-s', '1.0.0', 'system'],
      ['@acme/kapsle-x', '1.4.2', 'user'],
    ] as const) {
      expect(named(reading, name)).toMatchObject({ version, source, status: 'active' });
      expect(named(reading, name)).not.toHaveProperty('detail');
    }
  });

  it('[03 §2.3] without a system root and `plugins/` it shows only the built-ins', async () => {
    const { builtin } = fx.settings.roots;

    const reading = await packages(
      await bootPackages(fx, { plugins: { ...fx.settings, roots: { builtin } } }),
    );

    expect(reading.list.map(({ name }) => name)).toEqual([HOST]);
    expect(reading).toMatchObject({ pending: false, hasPrevious: false });
  });

  it('[04 §7] a package that is not active has its status, and a detail with the cause', async () => {
    await running({
      '@off/kapsle-off': pluginBlock('off'),
      '@bad/kapsle-bad': pluginBlock('bad', { contributes: 'bad.one' }),
      '@dup/kapsle-a': pluginBlock('dup', { contributes: [plugin('driver', 'dup.a')] }),
      '@dup/kapsle-b': pluginBlock('dup', { contributes: [plugin('driver', 'dup.b')] }),
      '@old/kapsle-old': pluginBlock('old', { requires: { '@gone/kapsle-gone': '^1' } }),
    });
    await fx.disable('@off/kapsle-off');

    const reading = await packages(await bootPackages(fx));

    for (const [name, status, cause] of [
      ['@off/kapsle-off', 'disabled', 'disabled'],
      ['@bad/kapsle-bad', 'invalid', 'contributes'],
      ['@dup/kapsle-a', 'conflict', 'dup'],
      ['@dup/kapsle-b', 'conflict', 'dup'],
      ['@old/kapsle-old', 'incompatible', '@gone/kapsle-gone'],
    ] as const) {
      expect(named(reading, name).status).toBe(status);
      expect(named(reading, name).detail).toContain(cause);
    }
  });

  it('[04 §7] the same name in two roots is two items, the later one `conflict`', async () => {
    await fx.addToRoot('system', '@acme/kapsle-x', { kapsle: pluginBlock('acme') });
    await running({ '@acme/kapsle-x': pluginBlock('acme') });

    const { list } = await packages(await bootPackages(fx));

    const copies = list.filter(({ name }) => name === '@acme/kapsle-x');
    expect(copies).toHaveLength(2);
    expect(copies.find(({ source }) => source === 'system')?.status).toBe('active');
    const later = copies.find(({ source }) => source === 'user');
    expect(later?.status).toBe('conflict');
    expect(later?.detail).toContain('@acme/kapsle-x');
  });

  it('[04 §9.2] with a broken `plugins.json` only the built-ins are active', async () => {
    await fx.addToRoot('system', '@sys/kapsle-s', { kapsle: pluginBlock('sys') });
    await running({ '@acme/kapsle-x': pluginBlock('acme') });
    await fx.pluginsJson('{ "disabled": ');

    const reading = await packages(await bootPackages(fx));

    expect(named(reading, HOST).status).toBe('active');
    for (const name of ['@sys/kapsle-s', '@acme/kapsle-x']) {
      expect(named(reading, name).status).toBe('disabled');
      expect(named(reading, name).detail).toContain('plugins.json');
    }
  });

  it.each([
    ['1.4.0', 'active'],
    ['2.0.0', 'incompatible'],
  ])(
    '[03 §2.5] `requires.kapsle` >=1.2 <2 with the release %s of the snapshot: %s',
    async (kapsleVersion, status) => {
      await running({
        '@acme/kapsle-x': pluginBlock('acme', { requires: { kapsle: '>=1.2 <2' } }),
      });

      const reading = await packages(
        await bootPackages(fx, { plugins: { ...fx.settings, kapsleVersion } }),
      );

      expect(named(reading, '@acme/kapsle-x').status).toBe(status);
    },
  );

  it('[03 §2.3] `requires` is as in the manifest, `{}` without one', async () => {
    const requires = { kapsle: '>=1.2 <2', '@good/kapsle-good': '^1' };
    await running({
      '@acme/kapsle-x': pluginBlock('acme', { requires }),
      '@good/kapsle-good': pluginBlock('good'),
    });

    const reading = await packages(await bootPackages(fx));

    expect(named(reading, '@acme/kapsle-x').requires).toEqual(requires);
    expect(named(reading, '@good/kapsle-good').requires).toEqual({});
  });

  it('[03 §2.3] `defines` holds the kinds of the package, `[]` without one', async () => {
    await running({
      '@acme/kapsle-x': pluginBlock('acme', { defines: [kind('acme.a'), kind('acme.b')] }),
      '@good/kapsle-good': pluginBlock('good'),
    });

    const reading = await packages(await bootPackages(fx));

    const kindsOf = (name: string) => named(reading, name).defines.map((entry) => entry.kind);
    expect(kindsOf(HOST).sort()).toEqual(['api', 'device', 'driver']);
    expect(kindsOf('@acme/kapsle-x').sort()).toEqual(['acme.a', 'acme.b']);
    expect(kindsOf('@good/kapsle-good')).toEqual([]);
  });
});

describe('packages: the plugins', () => {
  it('[03 §2.3] shows kind and id of each plugin, `unresolved` and without a label', async () => {
    const contributes = [plugin('driver', 'acme.wm'), plugin('device', 'acme.wm')];
    await running({ '@acme/kapsle-x': pluginBlock('acme', { contributes }) });

    const reading = await packages(await bootPackages(fx));

    const { plugins } = named(reading, '@acme/kapsle-x');
    expect(plugins).toHaveLength(2);
    expect(plugins).toEqual(
      expect.arrayContaining([
        { kind: 'driver', id: 'acme.wm', status: 'unresolved' },
        { kind: 'device', id: 'acme.wm', status: 'unresolved' },
      ]),
    );
    expect(named(reading, HOST).plugins).toEqual([]);
  });

  it('[03 §2.3] a package that is not active still shows what it declares', async () => {
    const declares = (namespace: string, requires: object) =>
      pluginBlock(namespace, { requires, defines: [kind(`${namespace}.thing`)] });
    await running({
      '@off/kapsle-off': declares('off', { kapsle: '^1' }),
      '@old/kapsle-old': declares('old', { kapsle: '^9' }),
      '@bad/kapsle-bad': { ...declares('bad', { kapsle: '^1' }), manifest: 1 },
    });
    await fx.disable('@off/kapsle-off');

    const reading = await packages(await bootPackages(fx));

    expect(named(reading, '@off/kapsle-off')).toMatchObject({
      status: 'disabled',
      requires: { kapsle: '^1' },
      defines: [{ kind: 'off.thing' }],
      plugins: [{ kind: 'driver', id: 'off.one', status: 'unresolved' }],
    });
    expect(named(reading, '@old/kapsle-old')).toMatchObject({
      status: 'incompatible',
      requires: { kapsle: '^9' },
      defines: [{ kind: 'old.thing' }],
      plugins: [{ kind: 'driver', id: 'old.one', status: 'unresolved' }],
    });
    expect(named(reading, '@bad/kapsle-bad')).toMatchObject({
      status: 'invalid',
      requires: {},
      defines: [],
      plugins: [],
    });
  });

  it('[04 §7] a plugin whose kind no active package defines is `unknown-kind`', async () => {
    const contributes = [plugin('driver', 'acme.one'), plugin('home-template', 'acme.plug')];
    await running({ '@acme/kapsle-x': pluginBlock('acme', { contributes }) });

    const reading = await packages(await bootPackages(fx));

    const unknown = pluginOf(reading, '@acme/kapsle-x', 'home-template', 'acme.plug');
    expect(unknown.status).toBe('unknown-kind');
    expect(unknown.detail).toContain('home-template');
    expect(pluginOf(reading, '@acme/kapsle-x', 'driver', 'acme.one').status).toBe('unresolved');
    expect(named(reading, '@acme/kapsle-x').status).toBe('active');
  });

  it('[03 §8] `keptOutside` follows the `defines` entry of the kind', async () => {
    await fx.addToRoot('builtin', '@kapsle/home', {
      kapsle: block({
        defines: [kind('home-template', { keptOutside: true }), kind('home-other')],
        contributes: [plugin('home-template', 'own'), plugin('home-other', 'other')],
      }),
    });
    const contributes = [plugin('driver', 'acme.one'), plugin('home-template', 'acme.plug')];
    await running({ '@acme/kapsle-x': pluginBlock('acme', { contributes }) });

    const reading = await packages(await bootPackages(fx));

    const x = '@acme/kapsle-x';
    expect(pluginOf(reading, '@kapsle/home', 'home-template', 'own').keptOutside).toBe(true);
    expect(pluginOf(reading, x, 'home-template', 'acme.plug').keptOutside).toBe(true);
    expect(pluginOf(reading, '@kapsle/home', 'home-other', 'other')).not.toHaveProperty(
      'keptOutside',
    );
    expect(pluginOf(reading, x, 'driver', 'acme.one')).not.toHaveProperty('keptOutside');
  });

  it('[03 §8] loads no plugin', async () => {
    const counter = `kapslePackagesLoads:${fx.stateDir}`;
    const source = `globalThis[${JSON.stringify(counter)}] = true; throw new Error('imported');`;
    fx.publish('@acme/kapsle-x', '1.0.0', {
      kapsle: pluginBlock('acme', { defines: [kind('acme.thing')] }),
      files: { 'dist/index.js': source, 'dist/kinds.js': source },
    });
    await fx.generation('current', ['@acme/kapsle-x@1.0.0']);
    const registry = await deviceRegistry();
    registry.addFailing('driver', 'acme.one', new Error('imported'));

    const reading = await packages(await bootPackages(fx, {}, registry));

    expect(pluginOf(reading, '@acme/kapsle-x', 'driver', 'acme.one').status).toBe('unresolved');
    expect(registry.loads.filter(([, id]) => !id.startsWith('main.'))).toEqual([]);
    expect(Reflect.has(globalThis, counter)).toBe(false);
  });
});

describe('packages: the settings', () => {
  const declared = { '@acme/kapsle-x': '1.4.2' };

  it('[03 §8] `locked` and `declared` follow the snapshot', async () => {
    const plugins = { ...fx.settings, locked: true, packages: declared };

    expect(await packages(await bootPackages(fx, { plugins }))).toMatchObject({
      locked: true,
      declared,
    });

    const free = await packages(await bootPackages(fx));
    expect(free.locked).toBe(false);
    expect(free).not.toHaveProperty('declared');
  });

  it('[03 §8] both follow an `onChange`, and subscribers get the new value', async () => {
    const booted = await bootPackages(fx);
    expect((await packages(booted)).locked).toBe(false);

    booted.control.set({ plugins: { ...fx.settings, locked: true, packages: declared } });

    expect(await packages(booted)).toMatchObject({ locked: true, declared });
    await vi.waitFor(() => {
      expect(lastEmitted(booted)).toMatchObject({ locked: true, declared });
    });

    booted.control.set({ plugins: fx.settings });

    expect(await packages(booted)).not.toHaveProperty('declared');
    await vi.waitFor(() => {
      expect(lastEmitted(booted).locked).toBe(false);
    });
  });

  it('[03 §2.3] packages is subscribable', async () => {
    const kinds = member(await read(await bootPackages(fx), '$introspect'), 'kinds');

    expect(member(member(member(kinds, 'main.packages'), 'fields'), '@')).toMatchObject({
      shape: 'reading',
      subscribe: true,
    });
  });
});
