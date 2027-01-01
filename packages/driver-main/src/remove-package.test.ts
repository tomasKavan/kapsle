import { millis, type ControlSnapshot } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reading, view } from './testing/config-fixtures.js';
import { call, callWithDeadline, failure } from './testing/main-fixtures.js';
import {
  change,
  changesOf,
  detailOf,
  disabledNames,
  disk,
  isLockFree,
  pointers,
  refusal,
  staged,
  type ShownStagedChanges,
} from './testing/package-methods-fixtures.js';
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
  type PackagesFixture,
} from './testing/packages-fixtures.js';

/** Drivers `a.one` and `a.two`, api `a.web`, and the controller `a.usb`. */
const A = '@a/kapsle-a';
const B = '@b/kapsle-b';
/** Not in `current`. */
const C = '@c/kapsle-c';
/** `requires` A. */
const X = '@x/kapsle-x';
/** `requires` X. */
const Y = '@y/kapsle-y';
const SYSTEM = '@sys/kapsle-s';
/** Built in: the driver `dali`, which nests a controller. */
const DALI = '@kapsle/driver-dali';

const dali = block({
  defines: [kind('dali-controller')],
  contributes: [plugin('driver', 'dali')],
});

let fx: PackagesFixture;
beforeEach(async () => {
  fx = await createPackagesFixture();
  await fx.addToRoot('builtin', DALI, { kapsle: dali });
  await fx.addToRoot('system', SYSTEM, { kapsle: pluginBlock('sys') });
  const contributes = [
    plugin('driver', 'a.one'),
    plugin('driver', 'a.two'),
    plugin('api', 'a.web'),
    plugin('dali-controller', 'a.usb'),
  ];
  fx.publish('only-a', '1.0.0');
  fx.publish('shared', '1.0.0');
  fx.publish(A, '1.0.0', {
    kapsle: pluginBlock('a', { contributes }),
    dependencies: { 'only-a': '^1', shared: '^1' },
  });
  fx.publish(B, '1.0.0', { kapsle: pluginBlock('b'), dependencies: { shared: '^1' } });
  fx.publish(C, '1.0.0', { kapsle: pluginBlock('c') });
  fx.publish(X, '1.0.0', { kapsle: pluginBlock('x', { requires: { [A]: '^1' } }) });
  fx.publish(Y, '1.0.0', { kapsle: pluginBlock('y', { requires: { [X]: '^1' } }) });
  await fx.generation('current', [`${A}@1.0.0`, `${B}@1.0.0`, `${X}@1.0.0`, `${Y}@1.0.0`]);
});
afterEach(() => fx.dispose());

type World = Partial<ControlSnapshot>;

/** The answer of a removal that has to be staged. */
async function removed(name: string, world: World = {}): Promise<ShownStagedChanges> {
  const answer = changesOf(await change(await bootPackages(fx, world), 'remove', name));
  const left = await staged(fx);
  expect(left).toBeDefined();
  expect(left?.filter((spec) => spec.startsWith(`${name}@`))).toEqual([]);
  return answer;
}

/** The error kind of a removal that changes nothing, with something staged and disabled before. */
async function refusedFor(name: string, world: World = {}): Promise<string> {
  await fx.generation(
    'next',
    [A, B, C, X, Y].map((each) => `${each}@1.0.0`),
  );
  await fx.disable(C);
  const booted = await bootPackages(fx, world);
  return refusal(fx, () => change(booted, 'remove', name));
}

describe('removePackage: what is staged', () => {
  it('[03 §8] stages `next` without the package and never writes `current`; the reading and its subscribers see it', async () => {
    const { current = '' } = await pointers(fx);
    const before = await disk(fx, current);
    const booted = await bootPackages(fx);

    expect(failure(await change(booted, 'remove', B))).toBe('ok');

    const after = await pointers(fx);
    expect(Object.keys(after)).toEqual(['current', 'next']);
    expect(after.current).toBe(current);
    expect(after.next).not.toBe(current);
    expect(await disk(fx, current)).toEqual(before);
    expect(await staged(fx)).toEqual([`${A}@1.0.0`, `${X}@1.0.0`, `${Y}@1.0.0`]);

    const now = await packages(booted);
    expect(now.pending).toBe(true);
    expect(named(now, B)).toMatchObject({ version: '1.0.0', status: 'active', pending: 'remove' });
    expect(named(now, A)).not.toHaveProperty('pending');
    await vi.waitFor(() => {
      const last = lastEmitted(booted);
      expect(last.pending).toBe(true);
      expect(named(last, B)).toMatchObject({ pending: 'remove' });
    });
  });

  it('[03 §2.5] `changes` has the package and the dependencies only it had', async () => {
    expect(await removed(A)).toEqual({
      changes: [
        { name: A, from: '1.0.0' },
        { name: 'only-a', from: '1.0.0' },
      ],
      usedBy: [],
    });
  });

  it('[04 §9.2] the only package: a generation without packages is staged', async () => {
    await fx.generation('current', [`${C}@1.0.0`]);

    expect(await removed(C)).toEqual({ changes: [{ name: C, from: '1.0.0' }], usedBy: [] });

    expect(await staged(fx)).toEqual([]);
  });

  it('[04 §9.2] with something staged: built from `next`, and the answer is against what runs', async () => {
    await fx.generation('current', [`${A}@1.0.0`, `${B}@1.0.0`]);
    await fx.generation('next', [`${A}@1.0.0`, `${B}@1.0.0`, `${C}@1.0.0`]);
    const config = reading({
      drivers: {
        A1: view({ type: 'a.one' }),
        B1: view({ type: 'b.one' }),
        C1: view({ type: 'c.one' }, 'dynamic', 'left-out'),
      },
    });

    expect(await removed(B, { config })).toEqual({
      changes: [
        { name: B, from: '1.0.0' },
        { name: C, to: '1.0.0' },
      ],
      usedBy: ['drivers.B1', 'drivers.C1'],
    });

    expect(await staged(fx)).toEqual([`${A}@1.0.0`, `${C}@1.0.0`]);
  });

  it('[04 §9.2] a disabled package: its name stays in `plugins.json`, also after a discard', async () => {
    await fx.disable(B);
    const booted = await bootPackages(fx);

    expect(failure(await change(booted, 'remove', B))).toBe('ok');
    expect(await staged(fx)).not.toContain(`${B}@1.0.0`);
    expect(await disabledNames(fx)).toEqual([B]);

    expect(failure(await call(booted, 'discardStaged'))).toBe('ok');
    expect(await disabledNames(fx)).toEqual([B]);
    const now = await packages(booted);
    expect(now.pending).toBe(false);
    expect(named(now, B).status).toBe('disabled');
  });

  it('[03 §2.5] npm gets the `registry` of the snapshot, after an `onChange` the new one', async () => {
    const booted = await bootPackages(fx, {
      plugins: { ...fx.settings, registry: 'https://one.test' },
    });
    expect(failure(await change(booted, 'remove', B))).toBe('ok');

    booted.control.set({ plugins: { ...fx.settings, registry: 'https://two.test' } });
    expect(failure(await change(booted, 'remove', Y))).toBe('ok');

    expect(fx.npm.runs.map(({ op, registry }) => [op, registry])).toEqual([
      ['remove', 'https://one.test'],
      ['remove', 'https://two.test'],
    ]);
  });
});

describe('removePackage: who uses it', () => {
  it('[03 §8] dynamic entries, by `type` and nested: staged, each in `usedBy` once', async () => {
    const usb = { use: 'a.usb' };
    const config = reading({
      drivers: {
        A1: view({ type: 'a.one' }),
        BOTH: view({ type: 'a.two', ctrl: usb }),
        D1: view({ type: 'dali', ctrl: usb }),
        D2: view({ type: 'dali' }),
        B1: view({ type: 'b.one' }),
      },
      apis: { W1: view({ type: 'a.web' }) },
    });
    const nested = {
      'drivers.BOTH': [{ kind: 'dali-controller', id: 'a.usb' }],
      'drivers.D1': [{ kind: 'dali-controller', id: 'a.usb' }],
    };

    expect((await removed(A, { config, nested })).usedBy).toEqual([
      'apis.W1',
      'drivers.A1',
      'drivers.BOTH',
      'drivers.D1',
    ]);
  });

  it('[03 §8] the `requires` of other packages is not met any more: staged, their entries are in `usedBy`', async () => {
    const config = reading({
      drivers: { X1: view({ type: 'x.one' }), Y1: view({ type: 'y.one' }) },
    });

    const { changes, usedBy } = await removed(A, { config });

    expect(usedBy).toEqual(['drivers.X1', 'drivers.Y1']);
    // X and Y stay installed
    expect(changes.map(({ name }) => name)).toEqual([A, 'only-a']);
    expect(await staged(fx)).toEqual([`${B}@1.0.0`, `${X}@1.0.0`, `${Y}@1.0.0`]);
  });

  it.each<[string, World]>([
    ['driver', { config: reading({ drivers: { S1: view({ type: 'a.one' }, 'static') } }) }],
    ['api', { config: reading({ apis: { S1: view({ type: 'a.web' }, 'static') } }) }],
  ])('[03 §8] a static %s entry: `in-use`', async (_what, world) => {
    expect(await refusedFor(A, world)).toBe('in-use');
  });

  it.each(['x.one', 'y.one'])(
    '[03 §8] a static entry whose `type` %s is lost through `requires`: `in-use`',
    async (type) => {
      const config = reading({ drivers: { S1: view({ type }, 'static') } });

      expect(await refusedFor(A, { config })).toBe('in-use');
    },
  );

  it('[03 §2.5] a static entry that loses only a nested plugin: staged, it is in `usedBy`', async () => {
    const world: World = {
      config: reading({
        drivers: { D1: view({ type: 'dali', ctrl: { use: 'a.usb' } }, 'static') },
      }),
      nested: { 'drivers.D1': [{ kind: 'dali-controller', id: 'a.usb' }] },
    };

    expect((await removed(A, world)).usedBy).toEqual(['drivers.D1']);
  });
});

describe('removePackage: a name in two roots', () => {
  it.each([
    ['built-in', DALI, dali, 'dali'],
    ['system', SYSTEM, pluginBlock('sys'), 'sys.one'],
  ])(
    '[03 §8] the user copy of a %s package: staged, the entries use the other copy',
    async (_what, name, kapsle, type) => {
      fx.publish(name, '1.1.0', { kapsle });
      await fx.generation('current', [`${name}@1.1.0`, `${B}@1.0.0`]);
      const config = reading({
        drivers: { S1: view({ type }, 'static'), D1: view({ type }) },
      });

      expect(await removed(name, { config })).toEqual({
        changes: [{ name, from: '1.1.0' }],
        usedBy: [],
      });

      expect(await staged(fx)).toEqual([`${B}@1.0.0`]);
    },
  );

  it.each([
    ['builtin', DALI],
    ['system', SYSTEM],
  ])('[03 §8] without a user copy: `%s`, npm is not run', async (expected, name) => {
    expect(await refusedFor(name)).toBe(expected);

    expect(fx.npm.runs).toEqual([]);
  });
});

describe('removePackage: refused', () => {
  it.each([
    ['in no root', '@gone/gone'],
    ['outside the npm grammar', '--prefix=/tmp'],
    ['of a dependency of a user package', 'shared'],
  ])('[03 §2.4] a name %s: `unknown-package`, npm is not run', async (_what, name) => {
    expect(await refusedFor(name)).toBe('unknown-package');

    expect(fx.npm.runs).toEqual([]);
  });

  it.each([
    ['[03 §8] npm fails', 'npm-failed'],
    ['[03 §2.5] the deadline of npm itself passes', 'timeout'],
  ] as const)('%s: `npm-failed` with the message of npm', async (_title, scripted) => {
    // one failure for each call
    fx.npm.fail(scripted, 2);
    expect(await refusedFor(B)).toBe('npm-failed');

    const res = await change(await bootPackages(fx), 'remove', B);

    expect(detailOf(res)).toContain(`scripted: ${scripted}`);
  });

  it('[05 §8] the deadline of the caller passes while npm runs: `timeout`', async () => {
    const booted = await bootPackages(fx);
    const npm = fx.pauseNpm();

    const { answer } = await callWithDeadline(booted, 'removePackage', { name: B }, 1000);
    await booted.ctx.clock.advance(millis(999));
    expect(answer()).toBeUndefined();
    await booted.ctx.clock.advance(millis(1));
    expect(answer()).toMatchObject({ ok: false, error: { kind: 'timeout' } });

    // the run goes on: let it end before the directory is deleted
    await npm.started;
    npm.resume();
    await vi.waitFor(() => {
      expect(isLockFree(fx)).toBe(true);
    });
  });
});
