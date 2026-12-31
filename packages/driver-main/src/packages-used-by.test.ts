import type { ControlSnapshot } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reading, view } from './testing/config-fixtures.js';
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
  type ShownPackages,
} from './testing/packages-fixtures.js';

const DALI = '@kapsle/driver-dali';
const ACME = '@acme/kapsle-x';

let fx: PackagesFixture;
beforeEach(async () => {
  fx = await createPackagesFixture();
  await fx.addToRoot('builtin', DALI, {
    kapsle: block({
      defines: [kind('dali-controller')],
      contributes: [plugin('driver', 'dali'), plugin('dali-controller', 'foxtron')],
    }),
  });
  fx.publish(ACME, '1.0.0', {
    kapsle: pluginBlock('acme', {
      contributes: [plugin('driver', 'acme.one'), plugin('dali-controller', 'acme.dali-usb')],
    }),
  });
  await fx.generation('current', [`${ACME}@1.0.0`]);
});
afterEach(() => fx.dispose());

const shown = async (snapshot: Partial<ControlSnapshot>): Promise<ShownPackages> =>
  packages(await bootPackages(fx, snapshot));

/** `usedBy` of the package, sorted: the design gives no order. */
const usedBy = (value: ShownPackages, name: string): readonly string[] =>
  [...named(value, name).usedBy].sort();

describe('packages: usedBy', () => {
  it.each(['dynamic', 'static'] as const)(
    '[03 §8] the `type` of a %s entry puts its key in the list of its package',
    async (source) => {
      const config = reading({ drivers: { X1: view({ type: 'acme.one' }, source) } });

      const value = await shown({ config });

      expect(usedBy(value, ACME)).toEqual(['drivers.X1']);
      expect(usedBy(value, DALI)).toEqual([]);
    },
  );

  it('[03 §8] a nested plugin puts the key in its package and in that of the `type`', async () => {
    const entry = { type: 'dali', ctrl: { use: 'acme.dali-usb' } };

    const value = await shown({
      config: reading({ drivers: { DALI1: view(entry) } }),
      nested: { 'drivers.DALI1': [{ kind: 'dali-controller', id: 'acme.dali-usb' }] },
    });

    expect(usedBy(value, DALI)).toEqual(['drivers.DALI1']);
    expect(usedBy(value, ACME)).toEqual(['drivers.DALI1']);
  });

  it('[03 §2.5] with the type and the nested plugin in one package the key is there once', async () => {
    const value = await shown({
      config: reading({ drivers: { DALI1: view({ type: 'dali', ctrl: { use: 'foxtron' } }) } }),
      nested: { 'drivers.DALI1': [{ kind: 'dali-controller', id: 'foxtron' }] },
    });

    expect(usedBy(value, DALI)).toEqual(['drivers.DALI1']);
  });

  it('[03 §2.3] a driver and an api with the same id and the same type are kept apart', async () => {
    await fx.addToRoot('builtin', '@kapsle/driver-twin', {
      kapsle: block({ contributes: [plugin('driver', 'twin')] }),
    });
    await fx.addToRoot('builtin', '@kapsle/api-twin', {
      kapsle: block({ contributes: [plugin('api', 'twin')] }),
    });
    const same = view({ type: 'twin' });

    const value = await shown({ config: reading({ drivers: { A: same }, apis: { A: same } }) });

    expect(usedBy(value, '@kapsle/driver-twin')).toEqual(['drivers.A']);
    expect(usedBy(value, '@kapsle/api-twin')).toEqual(['apis.A']);
  });

  it('[03 §2.3] a left-out entry whose type is in a disabled package is there', async () => {
    await fx.disable(ACME);
    const entry = view({ type: 'acme.one' }, 'dynamic', 'left-out');

    const value = await shown({ config: reading({ drivers: { X1: entry } }) });

    expect(named(value, ACME).status).toBe('disabled');
    expect(usedBy(value, ACME)).toEqual(['drivers.X1']);
  });

  it('[03 §2.3] an entry with an unknown type is in no list', async () => {
    const entry = view({ type: 'acme.nope' }, 'dynamic', 'left-out');

    const { list } = await shown({ config: reading({ drivers: { X1: entry } }) });

    expect(list.map((pkg) => pkg.usedBy)).toEqual([[], [], []]);
  });

  it('[03 §8] follows an `onChange` of the entries and of `nested`', async () => {
    const usb = view({ type: 'dali', ctrl: { use: 'acme.dali-usb' } });
    const foxtron = view({ type: 'dali', ctrl: { use: 'foxtron' } });
    const booted = await bootPackages(fx, {
      config: reading({ drivers: { X1: view({ type: 'acme.one' }) } }),
    });
    const expectUsedBy = async (acme: readonly string[], dali: readonly string[]) => {
      const now = await packages(booted);
      expect([usedBy(now, ACME), usedBy(now, DALI)]).toEqual([acme, dali]);
      await vi.waitFor(() => {
        const last = lastEmitted(booted);
        expect([usedBy(last, ACME), usedBy(last, DALI)]).toEqual([acme, dali]);
      });
    };
    await expectUsedBy(['drivers.X1'], []);

    // an entry with a nested plugin is added
    booted.control.set({
      config: reading({ drivers: { X1: view({ type: 'acme.one' }), D1: usb } }),
      nested: { 'drivers.D1': [{ kind: 'dali-controller', id: 'acme.dali-usb' }] },
    });
    await expectUsedBy(['drivers.D1', 'drivers.X1'], ['drivers.D1']);

    // another nested plugin, and another type
    booted.control.set({
      config: reading({ drivers: { X1: view({ type: 'dali' }), D1: foxtron } }),
      nested: { 'drivers.D1': [{ kind: 'dali-controller', id: 'foxtron' }] },
    });
    await expectUsedBy([], ['drivers.D1', 'drivers.X1']);

    // both are removed
    booted.control.set({ config: reading(), nested: {} });
    await expectUsedBy([], []);
  });
});
