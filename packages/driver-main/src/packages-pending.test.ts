import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  bootPackages,
  createPackagesFixture,
  named,
  packages,
  plugin,
  pluginBlock,
  type PackagesFixture,
  type ShownPackages,
} from './testing/packages-fixtures.js';

const A = '@a/kapsle-a';
const B = '@b/kapsle-b';
const C = '@c/kapsle-c';
const D = '@d/kapsle-d';
const E = '@e/kapsle-e';
const SYSTEM = '@sys/kapsle-s';

let fx: PackagesFixture;
beforeEach(async () => {
  fx = await createPackagesFixture();
  await fx.addToRoot('system', SYSTEM, { kapsle: pluginBlock('sys') });
  for (const [name, namespace] of [
    [A, 'a'],
    [B, 'b'],
    [C, 'c'],
    [D, 'd'],
    [E, 'e'],
  ] as const) {
    fx.publish(name, '1.0.0', { kapsle: pluginBlock(namespace) });
  }
  const contributes = [plugin('driver', 'a.one'), plugin('driver', 'a.two')];
  fx.publish(A, '2.0.0', { kapsle: pluginBlock('a', { contributes }) });
});
afterEach(() => fx.dispose());

/** Each package that waits for the restart as `[pending, next]`. */
const waiting = ({ list }: ShownPackages): unknown =>
  Object.fromEntries(
    list
      .filter((pkg) => 'pending' in pkg || 'next' in pkg)
      .map(({ name, pending, next }) => [name, [pending, next]]),
  );

/** Boots over `current`, then makes `change` on disk, as `kapsle plugins` does it. */
async function after(
  current: readonly string[],
  change: () => Promise<void>,
): Promise<ShownPackages> {
  await fx.generation('current', current);
  const booted = await bootPackages(fx);
  const before = await packages(booted);
  expect(before.pending).toBe(false);
  expect(waiting(before)).toEqual({});
  await change();
  return packages(booted);
}

describe('packages: what is staged', () => {
  it('[03 §2.3] nothing staged: nothing is pending', async () => {
    const reading = await after([`${A}@1.0.0`], () => Promise.resolve());

    expect(reading.pending).toBe(false);
    expect(waiting(reading)).toEqual({});
  });

  it('[03 §2.3] an install is a new item with `pending: install` and `next`', async () => {
    const reading = await after([`${A}@1.0.0`], () =>
      fx.generation('next', [`${A}@1.0.0`, `${B}@1.0.0`]),
    );

    expect(reading.pending).toBe(true);
    expect(waiting(reading)).toEqual({ [B]: ['install', '1.0.0'] });
    expect(named(reading, B).source).toBe('user');
  });

  it('[03 §2.3] the first install, with no `current` yet, is `install` too', async () => {
    const booted = await bootPackages(fx);
    expect((await packages(booted)).pending).toBe(false);

    await fx.generation('next', [`${A}@1.0.0`]);

    const reading = await packages(booted);
    expect(reading.pending).toBe(true);
    expect(waiting(reading)).toEqual({ [A]: ['install', '1.0.0'] });
  });

  it('[03 §2.3] an update has `next`; `version` and `plugins` stay those that run', async () => {
    const reading = await after([`${A}@1.0.0`], () => fx.generation('next', [`${A}@2.0.0`]));

    expect(reading.pending).toBe(true);
    expect(waiting(reading)).toEqual({ [A]: ['update', '2.0.0'] });
    expect(named(reading, A)).toMatchObject({ version: '1.0.0', status: 'active' });
    expect(named(reading, A).plugins.map(({ id }) => id)).toEqual(['a.one']);
  });

  it('[03 §2.3] a staged older version is an `update` too', async () => {
    const reading = await after([`${A}@2.0.0`], () => fx.generation('next', [`${A}@1.0.0`]));

    expect(waiting(reading)).toEqual({ [A]: ['update', '1.0.0'] });
    expect(named(reading, A).version).toBe('2.0.0');
  });

  it('[03 §2.3] a removed package stays in the list with `pending: remove`', async () => {
    const reading = await after([`${A}@1.0.0`, `${B}@1.0.0`], () =>
      fx.generation('next', [`${B}@1.0.0`]),
    );

    expect(reading.pending).toBe(true);
    expect(waiting(reading)).toEqual({ [A]: ['remove', undefined] });
    expect(named(reading, A)).toMatchObject({ version: '1.0.0', status: 'active' });
    expect(named(reading, A)).not.toHaveProperty('next');
  });

  it('[03 §2.3] the removal of the only package is `remove`', async () => {
    const reading = await after([`${A}@1.0.0`], () => fx.generation('next', []));

    expect(reading.pending).toBe(true);
    expect(waiting(reading)).toEqual({ [A]: ['remove', undefined] });
  });

  it.each([A, SYSTEM])(
    '[03 §2.3] %s disabled is still `active`, with `pending: disable`',
    async (name) => {
      const reading = await after([`${A}@1.0.0`], () => fx.disable(name));

      expect(reading.pending).toBe(true);
      expect(waiting(reading)).toEqual({ [name]: ['disable', undefined] });
      expect(named(reading, name).status).toBe('active');
      expect(named(reading, name)).not.toHaveProperty('next');
    },
  );

  it.each([A, SYSTEM])(
    '[03 §2.3] %s enabled is still `disabled`, with `pending: enable`',
    async (name) => {
      await fx.disable(name);

      const reading = await after([`${A}@1.0.0`], () => fx.disable());

      expect(reading.pending).toBe(true);
      expect(waiting(reading)).toEqual({ [name]: ['enable', undefined] });
      expect(named(reading, name).status).toBe('disabled');
      expect(named(reading, name)).not.toHaveProperty('next');
    },
  );

  it('[03 §2.3] disabled and enabled again before the restart: nothing is pending', async () => {
    await fx.generation('current', [`${A}@1.0.0`]);
    const booted = await bootPackages(fx);

    await fx.disable(A);
    expect((await packages(booted)).pending).toBe(true);
    await fx.disable();

    const reading = await packages(booted);
    expect(reading.pending).toBe(false);
    expect(waiting(reading)).toEqual({});
  });

  it('[03 §2.3] of several changes each item has its own, an unchanged one none', async () => {
    const reading = await after(
      [`${A}@1.0.0`, `${B}@1.0.0`, `${C}@1.0.0`, `${E}@1.0.0`],
      async () => {
        await fx.generation('next', [`${A}@2.0.0`, `${C}@1.0.0`, `${D}@1.0.0`, `${E}@1.0.0`]);
        await fx.disable(C);
      },
    );

    expect(reading.pending).toBe(true);
    expect(waiting(reading)).toEqual({
      [A]: ['update', '2.0.0'],
      [B]: ['remove', undefined],
      [C]: ['disable', undefined],
      [D]: ['install', '1.0.0'],
    });
  });

  it('[03 §2.3] a package that drops out with the change of another has no `pending`', async () => {
    const X = '@x/kapsle-x';
    fx.publish(X, '1.0.0', { kapsle: pluginBlock('x', { requires: { [A]: '>=1 <2' } }) });

    const reading = await after([`${A}@1.0.0`, `${X}@1.0.0`], () =>
      fx.generation('next', [`${X}@1.0.0`]),
    );

    expect(waiting(reading)).toEqual({ [A]: ['remove', undefined] });
    expect(named(reading, X).status).toBe('active');
  });

  it('[03 §2.3] a new transitive dependency is no item', async () => {
    fx.publish('crc', '4.3.2');
    fx.publish(B, '1.1.0', { kapsle: pluginBlock('b'), dependencies: { crc: '^4' } });

    const reading = await after([`${A}@1.0.0`], () =>
      fx.generation('next', [`${A}@1.0.0`, `${B}@1.1.0`]),
    );

    expect(waiting(reading)).toEqual({ [B]: ['install', '1.1.0'] });
    expect(reading.list.map(({ name }) => name)).not.toContain('crc');
  });

  it('[03 §2.3] with `next` removed nothing is pending any more', async () => {
    await fx.generation('current', [`${A}@1.0.0`]);
    const booted = await bootPackages(fx);
    await fx.generation('next', [`${A}@2.0.0`, `${B}@1.0.0`]);
    expect((await packages(booted)).pending).toBe(true);

    await fx.unstage();

    const reading = await packages(booted);
    expect(reading.pending).toBe(false);
    expect(waiting(reading)).toEqual({});
    expect(reading.list.map(({ name }) => name)).not.toContain(B);
  });

  it('[03 §2.3] what was staged before the driver starts is there from the first read', async () => {
    await fx.generation('current', [`${A}@1.0.0`]);
    await fx.generation('next', [`${A}@2.0.0`]);

    const reading = await packages(await bootPackages(fx));

    expect(reading.pending).toBe(true);
    expect(waiting(reading)).toEqual({ [A]: ['update', '2.0.0'] });
  });

  it('[03 §8] `hasPrevious` is false until a generation was replaced', async () => {
    await fx.generation('current', [`${A}@1.0.0`]);
    expect((await packages(await bootPackages(fx))).hasPrevious).toBe(false);

    await fx.generation('previous', [`${A}@1.0.0`]);
    await fx.generation('current', [`${A}@2.0.0`]);

    const reading = await packages(await bootPackages(fx));
    expect(reading.hasPrevious).toBe(true);
    expect(reading.pending).toBe(false);
  });
});
