import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { assembleManifest } from './assemble-manifest.js';
import {
  block,
  createFixture,
  detailOf,
  type Fixture,
  idsOf,
  kind,
  plugin,
  statusOf,
} from './testing/assembly-fixtures.js';

let fx: Fixture;
beforeEach(async () => {
  fx = await createFixture();
  await fx.addHost();
});
afterEach(() => fx.remove());

const assemble = (disabled: readonly string[] = []) => assembleManifest(fx.input({ disabled }));

/** A plugin package of the user root in the namespace `ns`. */
const addPackage = (
  name: string,
  ns: string,
  keys: Readonly<Record<string, unknown>> = {},
  version = '1.0.0',
) => fx.add('user', name, { version, kapsle: block({ namespaces: [ns], ...keys }) });

/** `@kapsle/home` of the system root, the owner of `home-template`. */
const addHome = () =>
  fx.add('system', '@kapsle/home', { kapsle: block({ defines: [kind('home-template')] }) });

describe('[04 §3] assembly: `requires`', () => {
  it('[04 §11] an unmet `kapsle` range is `incompatible`', async () => {
    await addPackage('@acme/kapsle-new', 'acme', {
      requires: { kapsle: '>=1.5 <2' },
      contributes: [plugin('driver', 'acme.wm')],
    });
    await addPackage('@good/kapsle-good', 'good', {
      requires: { kapsle: '>=1.2 <2' },
      contributes: [plugin('driver', 'good.one')],
    });

    const result = await assemble();

    expect(statusOf(result, '@acme/kapsle-new')).toEqual(['incompatible']);
    expect(detailOf(result, '@acme/kapsle-new')).toContain('kapsle');
    expect(statusOf(result, '@good/kapsle-good')).toEqual(['active']);
    expect(idsOf(result, 'driver')).toEqual(['good.one']);
  });

  it.each([
    ['^1', 'active'],
    ['^2', 'incompatible'],
  ])('[04 §3] requiring %s of an installed 1.3.0 package is `%s`', async (range, status) => {
    await addPackage('@acme/kapsle-solar', 'acme', {}, '1.3.0');
    await addPackage('@other/kapsle-profiles', 'other', {
      requires: { '@acme/kapsle-solar': range },
    });

    const result = await assemble();

    expect(statusOf(result, '@other/kapsle-profiles')).toEqual([status]);
    expect(statusOf(result, '@acme/kapsle-solar')).toEqual(['active']);
  });

  it('[04 §3] requiring an absent package is `incompatible`', async () => {
    await addPackage('@other/kapsle-profiles', 'other', {
      requires: { '@acme/kapsle-solar': '^2' },
    });

    const result = await assemble();

    expect(statusOf(result, '@other/kapsle-profiles')).toEqual(['incompatible']);
    expect(detailOf(result, '@other/kapsle-profiles')).toContain('@acme/kapsle-solar');
  });

  it.each([
    ['`kapsle`', { kapsle: '>=2' }],
    ['an absent package', { '@kapsle/absent': '^1' }],
  ])('[04 §7] an unmet range of a built-in on %s fails assembly', async (_name, requires) => {
    const add = (ranges: object) =>
      fx.add('builtin', '@kapsle/driver-x', { kapsle: block({ requires: ranges }) });
    await add({ kapsle: '>=1' });
    await expect(assemble()).resolves.toBeDefined();

    await add(requires);
    await expect(assemble()).rejects.toThrow();
  });
});

describe('[04 §6.1] assembly: kinds and cascade', () => {
  it("[04 §11] a disabled owner turns its kind's plugins `unknown-kind`", async () => {
    await addHome();
    await addPackage('@acme/kapsle-plug', 'acme', {
      contributes: [plugin('home-template', 'acme.plug'), plugin('driver', 'acme.wm')],
    });
    expect(idsOf(await assemble(), 'home-template')).toEqual(['acme.plug']);

    const result = await assemble(['@kapsle/home']);

    expect(statusOf(result, '@acme/kapsle-plug')).toEqual(['active']);
    expect(result.manifest.kinds.has('home-template')).toBe(false);
    expect(result.manifest.plugins.has('home-template')).toBe(false);
    expect(idsOf(result, 'driver')).toEqual(['acme.wm']);
    expect(result.unknownKinds).toMatchObject([
      { kind: 'home-template', id: 'acme.plug', package: '@acme/kapsle-plug' },
    ]);
    expect(result.unknownKinds[0]?.detail).toContain('home-template');
  });

  it('[04 §11] a disabled owner turns the packages that require it `incompatible`', async () => {
    await addHome();
    await addPackage('@acme/kapsle-plug', 'acme', {
      requires: { '@kapsle/home': '^1' },
      contributes: [plugin('driver', 'acme.wm')],
    });

    const result = await assemble(['@kapsle/home']);

    expect(statusOf(result, '@acme/kapsle-plug')).toEqual(['incompatible']);
    expect(detailOf(result, '@acme/kapsle-plug')).toContain('@kapsle/home');
    expect(idsOf(result, 'driver')).toEqual([]);
  });

  it('[04 §6.1] the cascade repeats until nothing changes', async () => {
    // named so that each dependant sorts before what it requires
    await addPackage('@z/kapsle-base', 'z');
    await addPackage('@y/kapsle-middle', 'y', {
      requires: { '@z/kapsle-base': '^1' },
      defines: [kind('y.thing')],
    });
    await addPackage('@x/kapsle-top', 'x', { requires: { '@y/kapsle-middle': '^1' } });
    await addPackage('@a/kapsle-user', 'a', { contributes: [plugin('y.thing', 'a.one')] });

    const result = await assemble(['@z/kapsle-base']);

    expect(statusOf(result, '@y/kapsle-middle')).toEqual(['incompatible']);
    expect(statusOf(result, '@x/kapsle-top')).toEqual(['incompatible']);
    expect(statusOf(result, '@a/kapsle-user')).toEqual(['active']);
    expect(result.manifest.kinds.has('y.thing')).toBe(false);
    expect(result.unknownKinds.map((p) => [p.kind, p.id])).toEqual([['y.thing', 'a.one']]);
  });

  it.each([
    ['invalid', [plugin('driver', 'unprefixed')]],
    ['conflict', [plugin('driver', 'acme.wm'), plugin('driver', 'acme.wm')]],
  ])('[04 §6.1] an owner dropped as `%s` takes its kinds along', async (status, contributes) => {
    await addPackage('@acme/kapsle-solar', 'acme', {
      defines: [kind('acme.profile')],
      contributes,
    });
    await addPackage('@other/kapsle-profiles', 'other', {
      contributes: [plugin('acme.profile', 'other.fronius')],
    });

    const result = await assemble();

    expect(statusOf(result, '@acme/kapsle-solar')).toEqual([status]);
    expect(statusOf(result, '@other/kapsle-profiles')).toEqual(['active']);
    expect(result.manifest.kinds.has('acme.profile')).toBe(false);
    expect(result.unknownKinds.map((p) => p.id)).toEqual(['other.fronius']);
  });

  it('[04 §7] a plugin of an undefined kind is `unknown-kind`, its package `active`', async () => {
    await addPackage('@acme/kapsle-wm', 'acme', {
      contributes: [plugin('nothing', 'acme.x'), plugin('driver', 'acme.wm')],
    });

    const result = await assemble();

    expect(statusOf(result, '@acme/kapsle-wm')).toEqual(['active']);
    expect(idsOf(result, 'driver')).toEqual(['acme.wm']);
    expect(result.manifest.plugins.has('nothing')).toBe(false);
    expect(result.unknownKinds).toMatchObject([
      { kind: 'nothing', id: 'acme.x', package: '@acme/kapsle-wm' },
    ]);
  });

  it('[04 §7] a built-in plugin of an undefined kind fails assembly', async () => {
    const add = (kindName: string) =>
      fx.add('builtin', '@kapsle/driver-x', {
        kapsle: block({ contributes: [plugin(kindName, 'x')] }),
      });
    await add('driver');
    await expect(assemble()).resolves.toBeDefined();

    await add('nothing');
    await expect(assemble()).rejects.toThrow();
  });
});
