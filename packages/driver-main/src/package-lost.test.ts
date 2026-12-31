import type { ControlSnapshot } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { reading, view } from './testing/config-fixtures.js';
import { failure } from './testing/main-fixtures.js';
import {
  ask,
  disk,
  fromNpm,
  install,
  staged,
  type ShownReport,
} from './testing/package-methods-fixtures.js';
import {
  block,
  bootPackages,
  createPackagesFixture,
  kind,
  plugin,
  pluginBlock,
  type PackagesFixture,
} from './testing/packages-fixtures.js';

/** 1.0.0 has all its plugins, 1.1.0 too, 2.0.0 only `a.one`. */
const A = '@a/kapsle-a';
const B = '@b/kapsle-b';
/** `requires` A below 2. */
const X = '@x/kapsle-x';
/** `requires` X. */
const Y = '@y/kapsle-y';

let fx: PackagesFixture;
beforeEach(async () => {
  fx = await createPackagesFixture();
  await fx.addToRoot('builtin', '@kapsle/driver-dali', {
    kapsle: block({
      defines: [kind('dali-controller')],
      contributes: [plugin('driver', 'dali')],
    }),
  });
  const all = [
    plugin('driver', 'a.one'),
    plugin('driver', 'a.two'),
    plugin('api', 'a.web'),
    plugin('dali-controller', 'a.usb'),
  ];
  fx.publish(A, '1.0.0', { kapsle: pluginBlock('a', { contributes: all }) });
  fx.publish(A, '1.1.0', { kapsle: pluginBlock('a', { contributes: all }) });
  fx.publish(A, '2.0.0', { kapsle: pluginBlock('a') });
  fx.publish(B, '1.0.0', { kapsle: pluginBlock('b') });
  fx.publish(X, '1.0.0', { kapsle: pluginBlock('x', { requires: { [A]: '>=1 <2' } }) });
  fx.publish(Y, '1.0.0', { kapsle: pluginBlock('y', { requires: { [X]: '^1' } }) });
  await fx.generation('current', [`${A}@1.0.0`, `${X}@1.0.0`, `${Y}@1.0.0`]);
});
afterEach(() => fx.dispose());

type World = Partial<ControlSnapshot>;

/** The report of an install that has to be staged. */
async function stagedBy(world: World, name: string, version: string): Promise<ShownReport> {
  const report = await install(await bootPackages(fx, world), fromNpm(name, version));
  expect(await staged(fx)).toContain(`${name}@${version}`);
  return report;
}

/** An install that has to be refused as `in-use`, with nothing changed on disk. */
async function expectInUse(world: World, name: string, version: string): Promise<void> {
  const before = await disk(fx);
  const booted = await bootPackages(fx, world);

  expect(failure(await ask(booted, 'installPackage', fromNpm(name, version)))).toBe('in-use');

  expect(await disk(fx)).toEqual(before);
}

/** An entry of the built-in `dali` with the nested controller `a.usb`. */
const nesting = (source: 'static' | 'dynamic'): World => ({
  config: reading({ drivers: { D1: view({ type: 'dali', ctrl: { use: 'a.usb' } }, source) } }),
  nested: { 'drivers.D1': [{ kind: 'dali-controller', id: 'a.usb' }] },
});

describe('`usedBy` of an install', () => {
  it('[03 §2.5] is `[]` when nothing uses the package', async () => {
    const config = reading({
      drivers: { D1: view({ type: 'dali' }), X1: view({ type: 'x.one' }) },
    });

    expect((await stagedBy({ config }, A, '1.1.0')).usedBy).toEqual([]);
  });

  it('[03 §2.5] has each entry whose type or nested plugin is in the package, once', async () => {
    const usb = { use: 'a.usb' };
    const config = reading({
      drivers: {
        A1: view({ type: 'a.one' }),
        BOTH: view({ type: 'a.two', ctrl: usb }),
        D1: view({ type: 'dali', ctrl: usb }),
        D2: view({ type: 'dali' }),
      },
      apis: { W1: view({ type: 'a.web' }) },
    });
    const nested = {
      'drivers.BOTH': [{ kind: 'dali-controller', id: 'a.usb' }],
      'drivers.D1': [{ kind: 'dali-controller', id: 'a.usb' }],
    };

    expect((await stagedBy({ config, nested }, A, '1.1.0')).usedBy).toEqual([
      'apis.W1',
      'drivers.A1',
      'drivers.BOTH',
      'drivers.D1',
    ]);
  });

  it('[03 §2.5] a first install has the left-out entry that waits for its plugin', async () => {
    const config = reading({ drivers: { B1: view({ type: 'b.one' }, 'dynamic', 'left-out') } });

    expect((await stagedBy({ config }, B, '1.0.0')).usedBy).toEqual(['drivers.B1']);
  });
});

describe('a plugin is lost: only dynamic entries use it', () => {
  it('[03 §2.5] the new version drops the plugin: staged, the entry is in `usedBy`', async () => {
    const config = reading({
      drivers: { A2: view({ type: 'a.two' }), D2: view({ type: 'dali' }) },
      apis: { W1: view({ type: 'a.web' }) },
    });

    expect((await stagedBy({ config }, A, '2.0.0')).usedBy).toEqual(['apis.W1', 'drivers.A2']);
  });

  it('[03 §8] the `requires` of another package is not met any more: staged, its entries are in `usedBy`', async () => {
    const config = reading({ drivers: { X1: view({ type: 'x.one' }) } });

    const report = await stagedBy({ config }, A, '2.0.0');

    expect(report).toMatchObject({ status: 'active', usedBy: ['drivers.X1'] });
    // X itself stays installed
    expect(report.changes).toEqual([{ name: A, from: '1.0.0', to: '2.0.0' }]);
    expect(await staged(fx)).toContain(`${X}@1.0.0`);
  });

  it('[03 §2.5] the same through a second package that `requires` the first', async () => {
    const config = reading({ drivers: { Y1: view({ type: 'y.one' }) } });

    expect((await stagedBy({ config }, A, '2.0.0')).usedBy).toEqual(['drivers.Y1']);
  });

  it('[03 §2.5] the new version drops a kind: entries that nest a plugin of it from another package', async () => {
    const OWNER = '@own/kapsle-own';
    const PART = '@part/kapsle-part';
    fx.publish(OWNER, '1.0.0', { kapsle: pluginBlock('own', { defines: [kind('own.part')] }) });
    fx.publish(OWNER, '1.1.0', { kapsle: pluginBlock('own') });
    fx.publish(PART, '1.0.0', {
      kapsle: pluginBlock('part', { contributes: [plugin('own.part', 'part.p')] }),
    });
    await fx.generation('current', [`${OWNER}@1.0.0`, `${PART}@1.0.0`]);
    const world: World = {
      config: reading({ drivers: { D1: view({ type: 'dali', part: { use: 'part.p' } }) } }),
      nested: { 'drivers.D1': [{ kind: 'own.part', id: 'part.p' }] },
    };

    expect((await stagedBy(world, OWNER, '1.1.0')).usedBy).toEqual(['drivers.D1']);
  });

  it('[03 §2.5] a plugin that was missing before is not lost', async () => {
    await fx.generation('current', [`${A}@1.0.0`, `${B}@1.0.0`]);
    await fx.disable(B);
    const config = reading({
      drivers: {
        B1: view({ type: 'b.one' }, 'dynamic', 'left-out'),
        GHOST: view({ type: 'ghost.one' }, 'dynamic', 'left-out'),
      },
    });

    expect((await stagedBy({ config }, A, '2.0.0')).usedBy).toEqual([]);
  });
});

describe('a plugin is lost: a static entry uses it', () => {
  it.each<[string, World]>([
    ['driver', { config: reading({ drivers: { A2: view({ type: 'a.two' }, 'static') } }) }],
    ['api', { config: reading({ apis: { W1: view({ type: 'a.web' }, 'static') } }) }],
  ])('[03 §2.5] the new version drops the `type` of a %s: `in-use`', async (_what, world) => {
    await expectInUse(world, A, '2.0.0');
  });

  it('[03 §2.5] `in-use` leaves what is staged already', async () => {
    await fx.generation('next', [`${A}@1.1.0`, `${X}@1.0.0`, `${Y}@1.0.0`]);
    const config = reading({ drivers: { A2: view({ type: 'a.two' }, 'static') } });

    await expectInUse({ config }, A, '2.0.0');
  });

  it.each(['x.one', 'y.one'])(
    '[03 §8] the `type` %s is lost through `requires`: `in-use`',
    async (type) => {
      await expectInUse(
        { config: reading({ drivers: { S1: view({ type }, 'static') } }) },
        A,
        '2.0.0',
      );
    },
  );

  it('[03 §2.5] only a nested plugin of it is lost: staged, the entry is in `usedBy`', async () => {
    expect((await stagedBy(nesting('static'), A, '2.0.0')).usedBy).toEqual(['drivers.D1']);
  });

  it('[03 §2.5] its plugin stays: staged, the entry is in `usedBy`', async () => {
    const config = reading({ drivers: { A1: view({ type: 'a.one' }, 'static') } });

    expect((await stagedBy({ config }, A, '2.0.0')).usedBy).toEqual(['drivers.A1']);
  });
});
