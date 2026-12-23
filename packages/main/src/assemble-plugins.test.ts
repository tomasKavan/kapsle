import { mkdir } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { assemblePlugins, type PluginAssembly } from './assemble-plugins.js';
import * as entry from './index.js';
import {
  block,
  createPluginRootFixture,
  driverBlock,
  type PluginRootFixture,
} from './testing/plugin-root-fixtures.js';

let fx: PluginRootFixture;
beforeEach(async () => {
  fx = await createPluginRootFixture();
  await fx.addHost();
});
afterEach(() => fx.remove());

const assemble = () => assemblePlugins(fx.input());

/** `source status` of each copy of a package, built-in first. */
const copiesOf = (result: PluginAssembly, name: string): readonly string[] =>
  result.packages
    .filter((p) => p.name === name)
    .map((p) => `${p.source} ${p.status}`)
    .sort();

const detailsOf = (result: PluginAssembly, name: string): readonly string[] =>
  result.packages
    .filter((p) => p.name === name)
    .flatMap((p) => (p.status === 'active' ? [] : [p.detail]));

const driversOf = (result: PluginAssembly): readonly string[] =>
  [...(result.manifest.plugins.get('driver')?.keys() ?? [])].sort();

const HOST = '@kapsle/module-sdk';
const BUILT_IN = '@kapsle/driver-x';
const SYSTEM = '@sys/kapsle-sys';
const USER = '@usr/kapsle-usr';

/** One healthy package with a driver in each root. */
async function addOnePerRoot(): Promise<void> {
  await fx.add(
    'builtin',
    BUILT_IN,
    block({ contributes: [{ kind: 'driver', id: 'builtin-one', path: './dist/index.js' }] }),
  );
  await fx.add('system', SYSTEM, driverBlock('sys'));
  await fx.add('user', USER, driverBlock('usr'));
}

const ALL_DRIVERS = ['builtin-one', 'sys.one', 'usr.one'];

describe('[04 §9] plugin roots', () => {
  it('[04 §9.1] the packages of the built-in, system and user roots are assembled, each with its source', async () => {
    await addOnePerRoot();

    const result = await assemble();

    expect(copiesOf(result, BUILT_IN)).toEqual(['builtin active']);
    expect(copiesOf(result, SYSTEM)).toEqual(['system active']);
    expect(copiesOf(result, USER)).toEqual(['user active']);
    expect(driversOf(result)).toEqual(ALL_DRIVERS);
    expect(result.issues).toEqual([]);
  });

  it('[04 §9.1] the built-in copy of a package wins over the system and user ones', async () => {
    const own = block({
      contributes: [{ kind: 'driver', id: 'builtin-one', path: './dist/index.js' }],
    });
    for (const source of ['builtin', 'system', 'user'] as const) {
      await fx.add(source, BUILT_IN, own);
    }

    const result = await assemble();

    expect(copiesOf(result, BUILT_IN)).toEqual([
      'builtin active',
      'system conflict',
      'user conflict',
    ]);
    expect(result.manifest.plugins.get('driver')?.get('builtin-one')?.root).toContain(
      fx.input().builtInRoot,
    );
  });

  it('[04 §9.1] the system copy of a package wins over the user one', async () => {
    await fx.add('system', SYSTEM, driverBlock('sys'));
    await fx.add('user', SYSTEM, driverBlock('sys'));

    const result = await assemble();

    expect(copiesOf(result, SYSTEM)).toEqual(['system active', 'user conflict']);
    expect(result.manifest.plugins.get('driver')?.get('sys.one')?.root).toContain(
      fx.input().systemRoot,
    );
  });

  it('[04 §9.1] a system root that is not there holds no packages', async () => {
    await fx.add('user', USER, driverBlock('usr'));

    const result = await assemble();

    expect(driversOf(result)).toEqual(['usr.one']);
    expect(result.issues).toEqual([]);
  });

  it('[04 §9.1] without a system root the other roots are assembled', async () => {
    await addOnePerRoot();
    const { builtInRoot, stateDir, kapsleVersion } = fx.input();

    const result = await assemblePlugins({ builtInRoot, stateDir, kapsleVersion });

    expect(driversOf(result)).toEqual(['builtin-one', 'usr.one']);
  });

  it.each([
    ['the state dir', (): Promise<unknown> => Promise.resolve()],
    ['`plugins/`', () => mkdir(fx.stateDir, { recursive: true })],
    ['`current`', () => fx.addToGeneration('gen-0001', USER, driverBlock('usr'))],
  ])('[04 §9.1] the user root is empty when %s is missing', async (_what, prepare) => {
    await prepare();

    const result = await assemble();

    expect(result.packages.map((p) => p.name)).toEqual([HOST]);
    expect(result.issues).toEqual([]);
  });

  it('[04 §9.2] `current` as a link to a generation is followed', async () => {
    await fx.addToGeneration('gen-0042', USER, driverBlock('usr'));
    await fx.link('current', 'gen-0042');

    const result = await assemble();

    expect(copiesOf(result, USER)).toEqual(['user active']);
    expect(driversOf(result)).toEqual(['usr.one']);
  });

  it('[04 §9.2] `next`, `previous` and other generations are not read', async () => {
    await fx.add('user', USER, driverBlock('usr'));
    await fx.addToGeneration('gen-0006', '@old/kapsle-old', driverBlock('old'));
    await fx.link('previous', 'gen-0006');
    await fx.addToGeneration('gen-0008', '@new/kapsle-new', driverBlock('new'));
    await fx.link('next', 'gen-0008');
    await fx.addToGeneration('gen-0005', '@stray/kapsle-stray', driverBlock('stray'));
    await fx.addToGeneration('.building-0009', '@half/kapsle-half', driverBlock('half'));

    const result = await assemble();

    expect(result.packages.map((p) => p.name).sort()).toEqual([HOST, USER]);
    expect(driversOf(result)).toEqual(['usr.one']);
  });

  it('[04 §9] `assemblePlugins` is exported by the package', async () => {
    await expect(entry.assemblePlugins(fx.input())).resolves.toMatchObject({ issues: [] });
  });
});

/** Text that is not `{ "disabled": string[] }`, or not JSON at all. */
const brokenFiles: readonly (readonly [string, string])[] = [
  ['does not parse', `{ "disabled": ["${USER}"`],
  ['is empty', ''],
  ['is not an object: an array', `["${USER}"]`],
  ['is not an object: a string', `"${USER}"`],
  ['is not an object: `null`', 'null'],
  ['has no `disabled`', '{}'],
  ['has a `disabled` that is not an array', `{ "disabled": "${USER}" }`],
  ['has a `disabled` that is not all strings', `{ "disabled": ["${USER}", 1] }`],
];

/** What 04 §9.2 asks of a `plugins.json` that is broken, whatever is wrong with it. */
async function expectNothingButBuiltIns(): Promise<void> {
  const result = await assemble();

  expect(copiesOf(result, HOST)).toEqual(['builtin active']);
  expect(copiesOf(result, BUILT_IN)).toEqual(['builtin active']);
  expect(copiesOf(result, SYSTEM)).toEqual(['system disabled']);
  expect(copiesOf(result, USER)).toEqual(['user disabled']);
  expect(detailsOf(result, SYSTEM)).toEqual([expect.stringContaining('plugins.json')]);
  expect(detailsOf(result, USER)).toEqual([expect.stringContaining('plugins.json')]);
  expect(driversOf(result)).toEqual(['builtin-one']);
  expect(result.issues).toEqual([
    expect.objectContaining({ code: 'rule', rule: 'plugins-json-invalid' }),
  ]);
}

describe('[04 §9.2] plugins.json', () => {
  beforeEach(addOnePerRoot);

  it('[04 §9.2] a listed system or user package is `disabled` and contributes nothing; the rest load', async () => {
    await fx.add('system', '@sys2/kapsle-kept', driverBlock('syskept'));
    await fx.add('user', '@usr2/kapsle-kept', driverBlock('usrkept'));
    await fx.writePluginsJson(JSON.stringify({ disabled: [SYSTEM, USER] }));

    const result = await assemble();

    expect(copiesOf(result, SYSTEM)).toEqual(['system disabled']);
    expect(copiesOf(result, USER)).toEqual(['user disabled']);
    expect(detailsOf(result, SYSTEM)).toEqual([expect.stringMatching(/./)]);
    expect(detailsOf(result, USER)).toEqual([expect.stringMatching(/./)]);
    expect(driversOf(result)).toEqual(['builtin-one', 'syskept.one', 'usrkept.one']);
    expect(result.issues).toEqual([]);
  });

  it('[04 §9.1] a listed built-in package stays `active`', async () => {
    await fx.writePluginsJson(JSON.stringify({ disabled: [BUILT_IN, HOST] }));

    const result = await assemble();

    expect(copiesOf(result, BUILT_IN)).toEqual(['builtin active']);
    expect(copiesOf(result, HOST)).toEqual(['builtin active']);
    expect(driversOf(result)).toEqual(ALL_DRIVERS);
  });

  it('[04 §9.2] a missing file disables nothing and gives no issue', async () => {
    await mkdir(fx.pluginsDir, { recursive: true });

    const result = await assemble();

    expect(driversOf(result)).toEqual(ALL_DRIVERS);
    expect(result.issues).toEqual([]);
  });

  it.each([
    ['an empty list', []],
    ['a name that is not installed', ['@acme/kapsle-gone']],
  ])('[04 §9.2] %s disables nothing and gives no issue', async (_what, disabled) => {
    await fx.writePluginsJson(JSON.stringify({ disabled }));

    const result = await assemble();

    expect(driversOf(result)).toEqual(ALL_DRIVERS);
    expect(result.issues).toEqual([]);
  });

  it.each(brokenFiles)(
    '[04 §9.2] a file that %s loads no system or user package and gives `plugins-json-invalid`',
    async (_what, text) => {
      await fx.writePluginsJson(text);

      await expectNothingButBuiltIns();
    },
  );

  it('[04 §9.2] a file that cannot be read is broken too', async () => {
    // a directory in its place: reading fails for every user, root included
    await mkdir(join(fx.pluginsDir, 'plugins.json'), { recursive: true });

    await expectNothingButBuiltIns();
  });
});

describe('[04 §11] failures', () => {
  it('[04 §11] a malformed `kapsle` block in a built-in package stops the start', async () => {
    await expect(assemble()).resolves.toBeDefined();

    await fx.add('builtin', BUILT_IN, block({ contributes: 'x' }));

    await expect(assemble()).rejects.toThrow();
  });

  it.each(['system', 'user'] as const)(
    '[04 §11] a malformed %s package is `invalid` with a detail and the rest load',
    async (source) => {
      await addOnePerRoot();
      await fx.add(source, '@bad/kapsle-bad', block({ contributes: 'x' }));

      const result = await assemble();

      expect(copiesOf(result, '@bad/kapsle-bad')).toEqual([`${source} invalid`]);
      expect(detailsOf(result, '@bad/kapsle-bad')).toEqual([expect.stringMatching(/./)]);
      expect(driversOf(result)).toEqual(ALL_DRIVERS);
    },
  );
});
