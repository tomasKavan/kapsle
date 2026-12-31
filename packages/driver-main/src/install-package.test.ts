import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { reading } from './testing/config-fixtures.js';
import {
  disk,
  fromNpm,
  inspect,
  install,
  METHODS,
  ask,
  pointers,
  staged,
  upload,
} from './testing/package-methods-fixtures.js';
import { failure } from './testing/main-fixtures.js';
import {
  bootPackages,
  createPackagesFixture,
  lastEmitted,
  named,
  packages,
  pluginBlock,
  type PackagesFixture,
} from './testing/packages-fixtures.js';

const A = '@a/kapsle-a';
const B = '@b/kapsle-b';
const C = '@c/kapsle-c';
const UPLOAD = '@up/kapsle-up';

let fx: PackagesFixture;
beforeEach(async () => {
  fx = await createPackagesFixture();
  fx.publish(A, '1.0.0', { kapsle: pluginBlock('a') });
  fx.publish(A, '2.0.0', { kapsle: pluginBlock('a') });
  fx.publish(B, '1.0.0', { kapsle: pluginBlock('b') });
  fx.publish(C, '1.0.0', { kapsle: pluginBlock('c') });
});
afterEach(() => fx.dispose());

describe('installPackage: what is staged', () => {
  it('[03 §8] stages `next` and never writes `current`; the reading and its subscribers see it', async () => {
    await fx.generation('current', [`${A}@1.0.0`]);
    const { current = '' } = await pointers(fx);
    const before = await disk(fx, current);
    const booted = await bootPackages(fx);

    const report = await install(booted, fromNpm(B));

    expect(report).toMatchObject({ name: B, version: '1.0.0', status: 'active' });
    const after = await pointers(fx);
    expect(Object.keys(after)).toEqual(['current', 'next']);
    expect(after.current).toBe(current);
    expect(after.next).toMatch(/^gen-\d+$/);
    expect(after.next).not.toBe(current);
    expect(await disk(fx, current)).toEqual(before);
    expect(await staged(fx)).toEqual([`${A}@1.0.0`, `${B}@1.0.0`]);

    const now = await packages(booted);
    expect(now.pending).toBe(true);
    expect(named(now, B)).toMatchObject({ pending: 'install', next: '1.0.0' });
    expect(named(now, A)).not.toHaveProperty('pending');
    await vi.waitFor(() => {
      const last = lastEmitted(booted);
      expect(last.pending).toBe(true);
      expect(named(last, B)).toMatchObject({ pending: 'install', next: '1.0.0' });
    });
  });

  it('[03 §2.5] the first install, with no `plugins/` yet', async () => {
    const booted = await bootPackages(fx);

    await install(booted, fromNpm(A, '1.0.0'));

    expect(Object.keys(await pointers(fx))).toEqual(['next']);
    expect(await staged(fx)).toEqual([`${A}@1.0.0`]);
    expect(named(await packages(booted), A)).toMatchObject({ pending: 'install', next: '1.0.0' });
  });

  it('[03 §2.5] an update: the reading shows `pending: update` and `next`', async () => {
    await fx.generation('current', [`${A}@1.0.0`]);
    const booted = await bootPackages(fx);

    await install(booted, fromNpm(A, '2.0.0'));

    expect(await staged(fx)).toEqual([`${A}@2.0.0`]);
    expect(named(await packages(booted), A)).toMatchObject({
      version: '1.0.0',
      pending: 'update',
      next: '2.0.0',
    });
  });

  it('[03 §2.5] a second install keeps what is staged already', async () => {
    await fx.generation('current', [`${A}@1.0.0`]);
    const booted = await bootPackages(fx);

    await install(booted, fromNpm(B));
    await install(booted, fromNpm(C));

    expect(await staged(fx)).toEqual([`${A}@1.0.0`, `${B}@1.0.0`, `${C}@1.0.0`]);
  });

  it('[03 §2.5] works in static mode', async () => {
    const config = reading({ mode: 'static', revision: 0 });
    const booted = await bootPackages(fx, { config });

    await install(booted, fromNpm(B));

    expect(await staged(fx)).toEqual([`${B}@1.0.0`]);
  });
});

describe('installPackage: the source', () => {
  it.each([
    ['an exact version', '1.0.0', '1.0.0'],
    ['a range: the highest version in it', '^1.0.0', '1.2.0'],
    ['no version: `latest`', undefined, '1.1.0'],
  ])('[03 §2.5] npm, %s', async (_what, version, expected) => {
    // `latest` is the last one published
    for (const more of ['1.2.0', '2.0.0', '1.1.0']) {
      fx.publish(B, more, { kapsle: pluginBlock('b') });
    }
    const booted = await bootPackages(fx);

    expect((await install(booted, fromNpm(B, version))).version).toBe(expected);

    expect(await staged(fx)).toEqual([`${B}@${expected}`]);
  });

  it('[03 §2.5] the bytes of a `.tgz`, base64 on the wire', async () => {
    const booted = await bootPackages(fx);

    const report = await install(booted, upload(fx, UPLOAD, { kapsle: pluginBlock('up') }));

    expect(report).toMatchObject({ name: UPLOAD, version: '3.0.0', status: 'active' });
    expect(await staged(fx)).toEqual([`${UPLOAD}@3.0.0`]);
  });

  it('[03 §2.5] `version` and `integrity` of a preview: staged as previewed, also with a newer version out', async () => {
    const booted = await bootPackages(fx);
    const preview = await inspect(booted, fromNpm(B));
    fx.publish(B, '1.3.0', { kapsle: pluginBlock('b') });
    const { name, version, integrity } = preview;

    expect(await install(booted, { npm: { name, version, integrity } })).toEqual(preview);

    expect(version).toBe('1.0.0');
    expect(await staged(fx)).toEqual([`${B}@1.0.0`]);
  });

  it.each(METHODS)(
    '[03 §8] %s gives npm the `registry` of the snapshot, after an `onChange` the new one',
    async (method) => {
      const booted = await bootPackages(fx, {
        plugins: { ...fx.settings, registry: 'https://one.test' },
      });
      expect(failure(await ask(booted, method, fromNpm(B)))).toBe('ok');

      booted.control.set({ plugins: { ...fx.settings, registry: 'https://two.test' } });
      expect(failure(await ask(booted, method, fromNpm(C)))).toBe('ok');

      expect(fx.npm.runs.map(({ registry }) => registry)).toEqual([
        'https://one.test',
        'https://two.test',
      ]);
    },
  );
});
