import type { ControlSnapshot } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reading, view } from './testing/config-fixtures.js';
import { failure, type Booted } from './testing/main-fixtures.js';
import {
  ask,
  change,
  disabledNames,
  disk,
  fromNpm,
  refusal,
  reportInInfo,
  staged,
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

/** 1.0.0 `requires` B, 2.0.0 does not. Both have the driver `a.one` and the controller `a.usb`. */
const A = '@a/kapsle-a';
const B = '@b/kapsle-b';
const C = '@c/kapsle-c';
const D = '@d/kapsle-d';
/** Claims the namespace of B: when both are enabled, both are `conflict`. */
const TWIN = '@b/kapsle-twin';
const SYSTEM = '@sys/kapsle-s';
/** Built in. */
const DALI = '@kapsle/driver-dali';
/** In no root. */
const GONE = '@gone/gone';
const BROKEN = '{ "disabled": ["@b/kapsle-b"';

type Switch = 'enable' | 'disable';

const dali = block({
  defines: [kind('dali-controller')],
  contributes: [plugin('driver', 'dali')],
});

let fx: PackagesFixture;
beforeEach(async () => {
  fx = await createPackagesFixture();
  await fx.addToRoot('builtin', DALI, { kapsle: dali });
  await fx.addToRoot('system', SYSTEM, { kapsle: pluginBlock('sys') });
  const contributes = [plugin('driver', 'a.one'), plugin('dali-controller', 'a.usb')];
  const requires = { [B]: '^1' };
  fx.publish(A, '1.0.0', { kapsle: pluginBlock('a', { contributes, requires }) });
  fx.publish(A, '2.0.0', { kapsle: pluginBlock('a', { contributes }) });
  fx.publish(B, '1.0.0', { kapsle: pluginBlock('b') });
  fx.publish(C, '1.0.0', { kapsle: pluginBlock('c') });
  fx.publish(D, '1.0.0', { kapsle: pluginBlock('d') });
  fx.publish(TWIN, '1.0.0', {
    kapsle: pluginBlock('b', { contributes: [plugin('driver', 'b.twin')] }),
  });
});
afterEach(() => fx.dispose());

/** A config with the one driver entry `E1`. */
const entry = (type: string, source: 'static' | 'dynamic'): Partial<ControlSnapshot> => ({
  config: reading({ drivers: { E1: view({ type }, source) } }),
});

/** Everything in `plugins/` but `plugins.json`. */
const besides = async (): Promise<readonly string[]> =>
  (await disk(fx)).filter((line) => !line.startsWith('plugins.json '));

/** A switch that has to succeed. */
async function switched(booted: Booted, what: Switch, name: string): Promise<void> {
  expect(failure(await change(booted, what, name))).toBe('ok');
}

describe('enablePackage and disablePackage: what changes', () => {
  it.each<[Switch, string, string]>([
    ['disable', 'user', B],
    ['disable', 'system', SYSTEM],
    ['enable', 'user', B],
    ['enable', 'system', SYSTEM],
  ])(
    '[03 §2.5] %s a %s package: only `plugins.json` changes; the reading and its subscribers see it',
    async (what, _source, name) => {
      const [before, after] =
        what === 'enable' ? [[name, GONE], [GONE]] : [[GONE], [name, GONE].sort()];
      await fx.generation('current', [`${B}@1.0.0`]);
      await fx.disable(...before);
      const others = await besides();
      const booted = await bootPackages(fx);

      await switched(booted, what, name);

      expect(await disabledNames(fx)).toEqual(after);
      expect(await besides()).toEqual(others);
      expect(fx.npm.runs).toEqual([]);
      const now = await packages(booted);
      expect(now.pending).toBe(true);
      expect(named(now, name)).toMatchObject({
        status: what === 'enable' ? 'disabled' : 'active',
        pending: what,
      });
      await vi.waitFor(() => {
        expect(named(lastEmitted(booted), name)).toMatchObject({ pending: what });
      });
    },
  );

  it.each<[Switch, Switch, readonly string[]]>([
    ['disable', 'enable', []],
    ['enable', 'disable', [B]],
  ])('[34-04-05 §6.2] %s, then %s: nothing is pending', async (first, second, disabled) => {
    await fx.generation('current', [`${B}@1.0.0`]);
    await fx.disable(...disabled);
    const booted = await bootPackages(fx);

    await switched(booted, first, B);
    expect((await packages(booted)).pending).toBe(true);
    await switched(booted, second, B);

    const now = await packages(booted);
    expect(now.pending).toBe(false);
    expect(named(now, B)).not.toHaveProperty('pending');
    await vi.waitFor(() => {
      expect(lastEmitted(booted).pending).toBe(false);
    });
  });
});

describe('disablePackage: who uses it', () => {
  it('[03 §2.5] a dynamic entry, by `type`: written', async () => {
    await fx.generation('current', [`${B}@1.0.0`]);

    await switched(await bootPackages(fx, entry('b.one', 'dynamic')), 'disable', B);

    expect(await disabledNames(fx)).toEqual([B]);
  });

  it('[03 §2.5] a static entry, only nested: written', async () => {
    await fx.generation('current', [`${A}@2.0.0`]);
    const booted = await bootPackages(fx, {
      config: reading({
        drivers: { D1: view({ type: 'dali', ctrl: { use: 'a.usb' } }, 'static') },
      }),
      nested: { 'drivers.D1': [{ kind: 'dali-controller', id: 'a.usb' }] },
    });

    await switched(booted, 'disable', A);

    expect(await disabledNames(fx)).toEqual([A]);
  });

  it.each([
    ['is in it', 'b.one'],
    ['is in a package that `requires` it', 'a.one'],
  ])('[03 §8] the `type` of a static entry %s: `in-use`', async (_what, type) => {
    await fx.generation('current', [`${A}@1.0.0`, `${B}@1.0.0`]);
    await fx.disable(GONE);
    const booted = await bootPackages(fx, entry(type, 'static'));

    expect(await refusal(fx, () => change(booted, 'disable', B))).toBe('in-use');
  });

  it.each([
    ['`next`, not with `current`', '1.0.0', '2.0.0'],
    ['`current`, not with `next`', '2.0.0', '1.0.0'],
  ])(
    '[03 §8] after it a static entry has its plugin with %s: `in-use`',
    async (_what, running, next) => {
      await fx.generation('current', [`${A}@${running}`, `${B}@1.0.0`]);
      await fx.generation('next', [`${A}@${next}`, `${B}@1.0.0`]);
      const booted = await bootPackages(fx, entry('a.one', 'static'));

      expect(await refusal(fx, () => change(booted, 'disable', B))).toBe('in-use');
    },
  );

  it('[03 §2.5] the running A requires it, the staged one does not: written after the restart', async () => {
    await fx.generation('current', [`${A}@1.0.0`, `${B}@1.0.0`]);
    await fx.generation('next', [`${A}@2.0.0`, `${B}@1.0.0`]);
    await fx.promote();

    await switched(await bootPackages(fx, entry('a.one', 'static')), 'disable', B);

    expect(await disabledNames(fx)).toEqual([B]);
  });
});

describe('enablePackage: a conflict', () => {
  const both = [`${B}@1.0.0`, `${TWIN}@1.0.0`];
  const alone = [`${B}@1.0.0`];

  it.each([
    ['in `current`, nothing staged', both, undefined],
    ['only in `current`', both, alone],
    ['only in `next`', alone, both],
  ])('[03 §8] with a package a static entry uses, %s: `in-use`', async (_where, running, next) => {
    await fx.generation('current', running);
    if (next !== undefined) await fx.generation('next', next);
    await fx.disable(TWIN);
    const booted = await bootPackages(fx, entry('b.one', 'static'));

    expect(await refusal(fx, () => change(booted, 'enable', TWIN))).toBe('in-use');
  });

  it('[03 §2.5] with a package only a dynamic entry uses: written', async () => {
    await fx.generation('current', both);
    await fx.disable(TWIN);

    await switched(await bootPackages(fx, entry('b.one', 'dynamic')), 'enable', TWIN);

    expect(await disabledNames(fx)).toEqual([]);
  });
});

describe('enablePackage and disablePackage: the name', () => {
  it('[03 §8] a package removed while disabled can come back', async () => {
    await fx.generation('current', [`${B}@1.0.0`, `${C}@1.0.0`]);
    await fx.disable(B);
    expect(failure(await change(await bootPackages(fx), 'remove', B))).toBe('ok');
    await fx.promote();
    const booted = await bootPackages(fx);

    const refused = await ask(booted, 'installPackage', fromNpm(B));
    expect(failure(refused)).toBe('not-active');
    expect(reportInInfo(refused).status).toBe('disabled');

    await switched(booted, 'enable', B);
    expect(await disabledNames(fx)).toEqual([]);

    expect(failure(await ask(booted, 'installPackage', fromNpm(B)))).toBe('ok');
    expect(await staged(fx)).toEqual([`${B}@1.0.0`, `${C}@1.0.0`]);
  });

  it.each<[Switch, string, readonly string[]]>([
    ['enable', 'not in `plugins.json`', [B]],
    ['disable', 'not in `plugins.json`', [B]],
    ['disable', 'in `plugins.json`', [B, GONE]],
  ])('[03 §8] %s a name in no root and %s: `unknown-package`', async (what, _where, disabled) => {
    await fx.generation('current', [`${B}@1.0.0`]);
    await fx.disable(...disabled);
    const booted = await bootPackages(fx);

    expect(await refusal(fx, () => change(booted, what, GONE))).toBe('unknown-package');
  });

  it.each<[Switch, string, readonly string[]]>([
    ['enable', 'without a user copy', []],
    ['disable', 'without a user copy', []],
    ['enable', 'with a user copy', [`${DALI}@1.1.0`]],
    ['disable', 'with a user copy', [`${DALI}@1.1.0`]],
  ])('[03 §8] %s the name of a built-in, %s: `builtin`', async (what, _copy, copies) => {
    fx.publish(DALI, '1.1.0', { kapsle: dali });
    await fx.generation('current', [`${B}@1.0.0`, ...copies]);
    await fx.disable(B);
    const booted = await bootPackages(fx);

    expect(await refusal(fx, () => change(booted, what, DALI))).toBe('builtin');
  });
});

describe('a broken `plugins.json`', () => {
  it.each<[Switch, string, string, readonly string[]]>([
    ['enable', 'leaves every other package disabled', A, [B, C, D, SYSTEM]],
    ['disable', 'writes the file too', A, [A, B, C, D, SYSTEM]],
    ['enable', 'takes a name in no root', GONE, [A, B, C, D, SYSTEM]],
  ])('[03 §8] %s %s', async (what, _result, name, disabled) => {
    await fx.generation('previous', [`${D}@1.0.0`]);
    await fx.generation('current', [`${A}@2.0.0`, `${B}@1.0.0`]);
    await fx.generation('next', [`${A}@2.0.0`, `${C}@1.0.0`]);
    await fx.pluginsJson(BROKEN);

    await switched(await bootPackages(fx), what, name);

    expect(await disabledNames(fx)).toEqual(disabled);
  });

  it.each([A, B])(
    '[04 §9.2] it broke while the daemon runs, static entries use two packages: enabling %s is `in-use`',
    async (name) => {
      await fx.generation('current', [`${A}@2.0.0`, `${B}@1.0.0`]);
      const booted = await bootPackages(fx, {
        config: reading({
          drivers: {
            A1: view({ type: 'a.one' }, 'static'),
            B1: view({ type: 'b.one' }, 'static'),
          },
        }),
      });
      await fx.pluginsJson(BROKEN);

      expect(await refusal(fx, () => change(booted, 'enable', name))).toBe('in-use');
    },
  );
});
