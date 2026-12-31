import { pathToFileURL } from 'node:url';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { assembleManifest } from './assemble-manifest.js';
import * as entry from './index.js';
import {
  block,
  copiesOf,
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

/** A healthy plugin package of the user root. */
const addGood = () =>
  fx.add('user', '@good/kapsle-good', {
    kapsle: block({ namespaces: ['good'], contributes: [plugin('driver', 'good.one')] }),
  });

const malformed: readonly (readonly [string, unknown])[] = [
  ['is not an object', 'yes'],
  ['has a `contributes` that is not a list', block({ contributes: 'acme.wm' })],
  ['has a plugin without an id', block({ contributes: [{ kind: 'driver', path: './a.js' }] })],
  ['has a plugin without a path', block({ contributes: [{ kind: 'driver', id: 'acme.wm' }] })],
  ['has a `defines` entry without a kind', block({ defines: [{ path: './kinds.js' }] })],
  ['has a `requires` that is not an object', block({ requires: '>=1' })],
];

/** Keys of a block that is well-formed but for the `keptOutside` of its `defines` entry. */
const definesKeptOutside = (name: string, keptOutside: unknown) => ({
  defines: [{ ...kind(name), keptOutside }],
});

const otherFormats: readonly (readonly [string, object])[] = [
  ['1', { manifest: 1 }],
  ['3', { manifest: 3 }],
  ['the string "2"', { manifest: '2' }],
  ['missing', {}],
];

describe('[04] assembly: shape and discovery', () => {
  it('[04 §11] a malformed `kapsle` block in a built-in package fails assembly', async () => {
    await fx.add('builtin', '@kapsle/driver-x', { kapsle: block() });
    await expect(assemble()).resolves.toBeDefined();

    await fx.add('builtin', '@kapsle/driver-x', { kapsle: block({ contributes: 'x' }) });
    await expect(assemble()).rejects.toThrow();
  });

  it.each(malformed)(
    '[04 §11] a plugin package whose block %s is `invalid` and the rest are `active`',
    async (_name, kapsle) => {
      await addGood();
      await fx.add('user', '@acme/kapsle-bad', { kapsle });

      const result = await assemble();

      expect(statusOf(result, '@acme/kapsle-bad')).toEqual(['invalid']);
      expect(detailOf(result, '@acme/kapsle-bad')).not.toBe('');
      expect(statusOf(result, '@good/kapsle-good')).toEqual(['active']);
      expect(idsOf(result, 'driver')).toEqual(['good.one']);
    },
  );

  it.each(otherFormats)(
    '[04 §3] a `manifest` of %s is a malformed block',
    async (_name, format) => {
      await fx.add('user', '@acme/kapsle-bad', {
        kapsle: {
          ...format,
          namespaces: ['acme'],
          contributes: [plugin('driver', 'acme.wm')],
        },
      });

      const result = await assemble();

      expect(statusOf(result, '@acme/kapsle-bad')).toEqual(['invalid']);
      expect(idsOf(result, 'driver')).toEqual([]);
    },
  );

  it('[04 §3] a package without a `kapsle` key is not read further', async () => {
    await addGood();
    await fx.add('user', 'left-pad');
    await fx.add('builtin', 'semver', { version: 'not a version' });

    const result = await assemble();

    expect(result.packages.map((p) => p.name).sort()).toEqual([
      '@good/kapsle-good',
      '@kapsle/module-sdk',
    ]);
  });

  it('[04 §3] `export` may be left out and `namespaceSegment` is on the kind entry', async () => {
    await fx.add('builtin', '@kapsle/hw-definitions', {
      kapsle: block({ defines: [{ ...kind('hw-definition'), namespaceSegment: 2 }] }),
    });
    await addGood();

    const { manifest } = await assemble();

    expect(manifest.plugins.get('driver')?.get('good.one')).not.toHaveProperty('export');
    expect(manifest.kinds.get('hw-definition')).not.toHaveProperty('export');
    expect(manifest.kinds.get('hw-definition')?.namespaceSegment).toBe(2);
    expect(manifest.kinds.get('driver')).not.toHaveProperty('namespaceSegment');
  });

  it('[04 §3] `keptOutside: true` of a `defines` entry is on the kind entry', async () => {
    await fx.add('builtin', '@kapsle/home', {
      kapsle: block(definesKeptOutside('home-template', true)),
    });

    const { manifest } = await assemble();

    expect(manifest.kinds.get('home-template')?.keptOutside).toBe(true);
  });

  it('[04 §3] a kind whose `defines` entry has no `keptOutside` has no such key', async () => {
    const { manifest } = await assemble();

    expect(manifest.kinds.get('driver')).toBeDefined();
    expect(manifest.kinds.get('driver')).not.toHaveProperty('keptOutside');
  });

  it.each([[false], ['true'], [1], [null]])(
    '[04 §11] a plugin package with `keptOutside: %j` is `invalid` and the rest are `active`',
    async (value) => {
      await addGood();
      await fx.add('user', '@acme/kapsle-bad', {
        kapsle: block({ namespaces: ['acme'], ...definesKeptOutside('acme.thing', value) }),
      });

      const result = await assemble();

      expect(statusOf(result, '@acme/kapsle-bad')).toEqual(['invalid']);
      expect(detailOf(result, '@acme/kapsle-bad')).not.toBe('');
      expect(result.manifest.kinds.has('acme.thing')).toBe(false);
      expect(statusOf(result, '@good/kapsle-good')).toEqual(['active']);
      expect(idsOf(result, 'driver')).toEqual(['good.one']);
    },
  );

  it('[04 §11] a built-in package with `keptOutside: false` fails assembly', async () => {
    const addHome = (value: boolean) =>
      fx.add('builtin', '@kapsle/home', {
        kapsle: block(definesKeptOutside('home-template', value)),
      });
    await addHome(true);
    await expect(assemble()).resolves.toBeDefined();

    await addHome(false);
    await expect(assemble()).rejects.toThrow();
  });

  it('[04 §6.1] top-level and `@scope/` packages are found, nothing deeper', async () => {
    const contributes = (id: string) => block({ namespaces: [id], contributes: [] });
    await fx.add('user', 'kapsle-top', { kapsle: contributes('top') });
    await fx.add('user', '@acme/kapsle-scoped', { kapsle: contributes('acme') });
    await fx.add('user', 'kapsle-top/node_modules/kapsle-nested', {
      kapsle: contributes('nested'),
    });
    await fx.add('user', '@acme/kapsle-scoped/node_modules/@acme/kapsle-deep', {
      kapsle: contributes('deep'),
    });

    const result = await assemble();

    expect(result.packages.map((p) => p.name).sort()).toEqual([
      '@acme/kapsle-scoped',
      '@kapsle/module-sdk',
      'kapsle-top',
    ]);
  });

  it('[04 §6.1] entries carry the package, path, export, version and root', async () => {
    const root = await fx.add('system', '@acme/kapsle-solar', {
      version: '2.3.4',
      kapsle: block({
        namespaces: ['acme'],
        defines: [{ kind: 'acme.profile', path: './dist/kinds.js', export: 'profileKind' }],
        contributes: [
          { kind: 'acme.profile', id: 'acme.fronius', path: './dist/a.js', export: 'Fronius' },
        ],
      }),
    });

    const result = await assemble();

    const common = { package: '@acme/kapsle-solar', version: '2.3.4', root };
    expect(result.manifest.kinds.get('acme.profile')).toEqual({
      ...common,
      path: './dist/kinds.js',
      export: 'profileKind',
    });
    expect(result.manifest.plugins.get('acme.profile')?.get('acme.fronius')).toEqual({
      ...common,
      path: './dist/a.js',
      export: 'Fronius',
    });
    expect(copiesOf(result, '@acme/kapsle-solar')).toEqual([
      {
        name: '@acme/kapsle-solar',
        version: '2.3.4',
        root,
        source: 'system',
        status: 'active',
        requires: {},
        defines: [{ kind: 'acme.profile' }],
        contributes: [{ kind: 'acme.profile', id: 'acme.fronius' }],
      },
    ]);
  });

  it('[04 §6.1] a package gives what its block declares, also when it is not active', async () => {
    const declares = (ns: string, requires: object) => ({
      kapsle: block({
        namespaces: [ns],
        requires,
        defines: [{ ...kind(`${ns}.kept`), keptOutside: true }, kind(`${ns}.thing`)],
        contributes: [plugin('driver', `${ns}.wm`), plugin(`${ns}.thing`, `${ns}.one`)],
      }),
    });
    await fx.add('user', '@on/kapsle-on', declares('on', { kapsle: '^1' }));
    await fx.add('user', '@off/kapsle-off', declares('off', { kapsle: '^1' }));
    await fx.add('user', '@old/kapsle-old', declares('old', { kapsle: '^9' }));

    const result = await assemble(['@off/kapsle-off']);

    for (const [ns, status, range] of [
      ['on', 'active', '^1'],
      ['off', 'disabled', '^1'],
      ['old', 'incompatible', '^9'],
    ] as const) {
      const [pkg] = copiesOf(result, `@${ns}/kapsle-${ns}`);
      expect(pkg).toMatchObject({ status, requires: { kapsle: range } });
      expect(pkg?.defines).toEqual([
        { kind: `${ns}.kept`, keptOutside: true },
        { kind: `${ns}.thing` },
      ]);
      expect(pkg?.contributes).toEqual([
        { kind: 'driver', id: `${ns}.wm` },
        { kind: `${ns}.thing`, id: `${ns}.one` },
      ]);
    }
  });

  it.each(malformed)(
    '[04 §6.1] a package whose block %s declares nothing',
    async (_name, kapsle) => {
      await fx.add('user', '@acme/kapsle-bad', { kapsle });

      const [pkg] = copiesOf(await assemble(), '@acme/kapsle-bad');

      expect(pkg).toMatchObject({ status: 'invalid', requires: {}, defines: [], contributes: [] });
    },
  );

  it('[04 §9.3] assembly is exported by the public entry of `module-sdk`', async () => {
    await addGood();

    const result = await entry.assembleManifest(fx.input());

    expect(idsOf(result, 'driver')).toEqual(['good.one']);
  });
});

describe('[04] assembly: laziness', () => {
  it('[04 §11] assembly imports no kind and no plugin module', async () => {
    const counter = `kapsleLoads:${fx.rootPath('user')}`;
    const loads = (): unknown => Reflect.get(globalThis, counter) ?? 0;
    const source = `const k = ${JSON.stringify(counter)};
globalThis[k] = (globalThis[k] ?? 0) + 1;
export default () => ({});
`;
    const root = await fx.add('user', '@acme/kapsle-lazy', {
      kapsle: block({
        namespaces: ['acme'],
        defines: [kind('acme.thing')],
        contributes: [plugin('driver', 'acme.wm'), plugin('acme.thing', 'acme.one')],
      }),
      files: { 'dist/index.js': source, 'dist/kinds.js': source },
    });

    const result = await assemble();

    expect(idsOf(result, 'acme.thing')).toEqual(['acme.one']);
    expect(loads()).toBe(0);
    // the counter does count
    await import(/* @vite-ignore */ pathToFileURL(join(root, 'dist/index.js')).href);
    expect(loads()).toBe(1);
  });

  it('[04 §11] assembly of a kind with `keptOutside: true` imports nothing', async () => {
    const counter = `kapsleKeptOutsideLoads:${fx.rootPath('user')}`;
    const loads = (): unknown => Reflect.get(globalThis, counter) ?? 0;
    const source = `const k = ${JSON.stringify(counter)};
globalThis[k] = (globalThis[k] ?? 0) + 1;
export default {};
`;
    const root = await fx.add('user', '@acme/kapsle-lazy', {
      kapsle: block({ namespaces: ['acme'], ...definesKeptOutside('acme.thing', true) }),
      files: { 'dist/kinds.js': source },
    });

    const { manifest } = await assemble();

    expect(manifest.kinds.has('acme.thing')).toBe(true);
    expect(loads()).toBe(0);
    // the counter does count
    await import(/* @vite-ignore */ pathToFileURL(join(root, 'dist/kinds.js')).href);
    expect(loads()).toBe(1);
  });
});

describe('[04] assembly: ids and roots', () => {
  it('[04 §11] a duplicate id within a kind is `conflict`', async () => {
    await addGood();
    await fx.add('user', '@acme/kapsle-twice', {
      kapsle: block({
        namespaces: ['acme'],
        contributes: [plugin('driver', 'acme.wm'), plugin('driver', 'acme.wm')],
      }),
    });

    const result = await assemble();

    expect(statusOf(result, '@acme/kapsle-twice')).toEqual(['conflict']);
    expect(detailOf(result, '@acme/kapsle-twice')).toContain('acme.wm');
    expect(idsOf(result, 'driver')).toEqual(['good.one']);
  });

  it('[04 §7] a duplicate id between two built-in packages fails assembly', async () => {
    const addB = (id: string) =>
      fx.add('builtin', '@kapsle/driver-b', {
        kapsle: block({ contributes: [plugin('driver', id)] }),
      });
    await fx.add('builtin', '@kapsle/driver-a', {
      kapsle: block({ contributes: [plugin('driver', 'dali')] }),
    });
    await addB('onewire');
    await expect(assemble()).resolves.toBeDefined();

    await addB('dali');
    await expect(assemble()).rejects.toThrow();
  });

  it('[04 §7] a later `@kapsle/*` package repeating a built-in id is `conflict`', async () => {
    const contributes = [plugin('driver', 'dali')];
    await fx.add('builtin', '@kapsle/driver-dali', { kapsle: block({ contributes }) });
    await fx.add('user', '@kapsle/home', { kapsle: block({ contributes }) });

    const result = await assemble();

    expect(statusOf(result, '@kapsle/driver-dali')).toEqual(['active']);
    expect(statusOf(result, '@kapsle/home')).toEqual(['conflict']);
    expect(result.manifest.plugins.get('driver')?.get('dali')?.package).toBe('@kapsle/driver-dali');
  });

  it('[04 §11] the same id under two kinds is accepted', async () => {
    await fx.add('user', '@acme/kapsle-wm', {
      kapsle: block({
        namespaces: ['acme'],
        contributes: [plugin('driver', 'acme.wm'), plugin('device', 'acme.wm')],
      }),
    });

    const result = await assemble();

    expect(statusOf(result, '@acme/kapsle-wm')).toEqual(['active']);
    expect(idsOf(result, 'driver')).toEqual(['acme.wm']);
    expect(idsOf(result, 'device')).toEqual(['acme.wm']);
  });

  it('[04 §11] of one package in two roots the earlier copy is used', async () => {
    const pkg = (version: string, id: string) => ({
      version,
      kapsle: block({ namespaces: ['acme'], contributes: [plugin('driver', id)] }),
    });
    const root = await fx.add('system', '@acme/kapsle-wm', pkg('1.0.0', 'acme.old'));
    await fx.add('user', '@acme/kapsle-wm', pkg('2.0.0', 'acme.new'));

    const result = await assemble();

    expect(copiesOf(result, '@acme/kapsle-wm').map((p) => [p.source, p.status])).toEqual([
      ['system', 'active'],
      ['user', 'conflict'],
    ]);
    expect(detailOf(result, '@acme/kapsle-wm')).not.toBe('');
    expect(idsOf(result, 'driver')).toEqual(['acme.old']);
    expect(result.manifest.plugins.get('driver')?.get('acme.old')).toMatchObject({
      version: '1.0.0',
      root,
    });
  });

  it('[04 §11] a later copy of a built-in package is `conflict` and not fatal', async () => {
    const pkg = { kapsle: block({ contributes: [plugin('driver', 'dali')] }) };
    const root = await fx.add('builtin', '@kapsle/driver-dali', pkg);
    await fx.add('user', '@kapsle/driver-dali', pkg);

    const result = await assemble();

    expect(statusOf(result, '@kapsle/driver-dali')).toEqual(['active', 'conflict']);
    expect(result.manifest.plugins.get('driver')?.get('dali')?.root).toBe(root);
  });

  it('[04 §6.1] a disabled package is `disabled` and contributes nothing', async () => {
    await addGood();
    for (const [source, ns] of [
      ['system', 'sys'],
      ['user', 'acme'],
    ] as const) {
      await fx.add(source, `@${ns}/kapsle-off`, {
        kapsle: block({
          namespaces: [ns],
          defines: [kind(`${ns}.thing`)],
          contributes: [plugin('driver', `${ns}.wm`)],
        }),
      });
    }

    const result = await assemble(['@sys/kapsle-off', '@acme/kapsle-off']);

    expect(statusOf(result, '@sys/kapsle-off')).toEqual(['disabled']);
    expect(statusOf(result, '@acme/kapsle-off')).toEqual(['disabled']);
    expect(detailOf(result, '@acme/kapsle-off')).not.toBe('');
    expect(idsOf(result, 'driver')).toEqual(['good.one']);
    expect(result.manifest.kinds.has('sys.thing')).toBe(false);
    expect(result.manifest.kinds.has('acme.thing')).toBe(false);
  });

  it('[04 §9.1] a built-in package cannot be disabled', async () => {
    await fx.add('builtin', '@kapsle/driver-dali', {
      kapsle: block({ contributes: [plugin('driver', 'dali')] }),
    });

    const result = await assemble(['@kapsle/driver-dali']);

    expect(statusOf(result, '@kapsle/driver-dali')).toEqual(['active']);
    expect(idsOf(result, 'driver')).toEqual(['dali']);
  });
});
