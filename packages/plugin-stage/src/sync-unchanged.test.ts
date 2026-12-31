// When `sync` answers `unchanged`, and when it stages again (04 §9.5).
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { DeclaredPackages } from './built-from-packages.js';
import { pin, pluginBlock } from './testing/stage-fixtures.js';
import { createSyncFixture, type SyncFixture, type SyncOptions } from './testing/sync-fixtures.js';

const A = '@acme/a';
const B = '@bee/b';
const C = '@cat/c';

const STAGED = { ok: true, outcome: 'staged' };
const UNCHANGED = { ok: true, outcome: 'unchanged' };

let fx: SyncFixture;

beforeEach(async () => {
  fx = await createSyncFixture();
  fx.publish(A, '1.0.0', { kapsle: pluginBlock('acme') });
  fx.publish(A, '1.1.0', { kapsle: pluginBlock('acme') });
  fx.publish(B, '1.0.0', { kapsle: pluginBlock('bee') });
});
afterEach(() => fx.dispose());

/** `unchanged`, npm not run, nothing written. */
async function expectUnchanged(packages: DeclaredPackages): Promise<void> {
  const before = await fx.snapshot();
  const runs = fx.npm.runs.length;

  expect(await fx.sync(packages)).toEqual(UNCHANGED);

  expect(fx.npm.runs).toHaveLength(runs);
  expect(await fx.snapshot()).toEqual(before);
}

/** Another generation is staged than before; returns it. */
async function expectStaged(packages: DeclaredPackages, options?: SyncOptions): Promise<string> {
  const { next } = await fx.pointers();

  expect(await fx.sync(packages, options)).toEqual(STAGED);

  const gen = await fx.staged();
  expect(gen).not.toBe(next);
  expect(await fx.specs(gen)).toEqual(packages);
  return gen;
}

/** `pointer` → `gen`, as a `sync` of `packages` left it. */
async function has(
  pointer: 'current' | 'next',
  gen: string,
  packages: DeclaredPackages,
): Promise<void> {
  await fx.synced(gen, packages);
  await fx.link(pointer, gen);
}

/** Makes the start refuse the generation `gen` (04 §9.2). */
const breakGeneration = (gen: string): Promise<void> =>
  fx.edit(gen, 'staged.json', (json) => {
    json['packages'] = [{ ...pin(A, '9.9.9'), spec: '^1.0.0' }];
  });

describe('[04 §9.5] a second `sync` of the same `packages`', () => {
  it('[04 §11] is `unchanged` before and after the restart', async () => {
    const { spec } = await fx.tarball('c.tgz', C, '3.0.0');
    const packages = { [A]: '^1.0.0', [B]: '1.0.0', [C]: spec };
    await expectStaged(packages);
    // it does not look for newer versions
    fx.publish(A, '1.2.0', { kapsle: pluginBlock('acme') });

    await expectUnchanged(packages);
    await fx.restart();
    await expectUnchanged(packages);
  });

  it('[04 §11] `{}` without a generation is `unchanged`', async () => {
    await expectUnchanged({});

    expect(await fx.entries()).toEqual([]);
  });

  it('[04 §9.5] `{}` with a generation without packages is `unchanged`', async () => {
    await has('current', 'gen-0007', { [A]: '1.0.0' });
    await expectStaged({});

    await expectUnchanged({});
    await fx.restart();
    await expectUnchanged({});
  });
});

describe('[04 §9.5] a `sync` stages again', () => {
  it('[04 §11] for a changed spec that the installed version fits', async () => {
    await has('current', 'gen-0007', { [A]: '^1.0.0', [B]: '1.0.0' });

    const gen = await expectStaged({ [A]: '^1.1.0', [B]: '1.0.0' });

    expect((await fx.contents(gen)).staged).toEqual([pin(A, '1.1.0'), pin(B, '1.0.0')]);
  });

  it.each<[string, DeclaredPackages, readonly string[]]>([
    ['added', { [A]: '1.0.0', [B]: '1.0.0' }, [A, B]],
    ['taken out', {}, []],
  ])('[04 §9.5] for a package %s', async (_what, packages, names) => {
    await has('current', 'gen-0007', { [A]: '1.0.0' });

    const gen = await expectStaged(packages);

    expect((await fx.contents(gen)).manifest).toEqual(names);
  });

  it('[04 §11] for a tarball with other bytes under the same path', async () => {
    const old = await fx.tarball('c.tgz', C, '3.0.0');
    await has('current', 'gen-0007', { [C]: old.spec });
    const now = await fx.tarball('c.tgz', C, '3.0.0', '// other');
    expect(now.spec).toBe(old.spec);

    const gen = await expectStaged({ [C]: now.spec });

    expect((await fx.contents(gen)).staged).toEqual([now.pin]);
    expect(now.pin.integrity).not.toBe(old.pin.integrity);
    await expectUnchanged({ [C]: now.spec });
  });

  it('[04 §11] for a generation without `spec`, made by an install', async () => {
    expect(await fx.install({ npm: { name: A, version: '1.0.0' } })).toMatchObject(STAGED);

    await expectStaged({ [A]: '1.0.0' });
  });

  it('[04 §11] with `update`, with the newer version in a range', async () => {
    await has('current', 'gen-0007', { [A]: '^1.0.0' });
    fx.publish(A, '1.2.0', { kapsle: pluginBlock('acme') });

    const gen = await expectStaged({ [A]: '^1.0.0' }, { update: true });

    expect((await fx.contents(gen)).staged).toEqual([pin(A, '1.2.0')]);
  });

  it('[04 §9.5] with `update`, also when nothing is newer', async () => {
    await has('current', 'gen-0007', { [A]: '^1.0.0' });

    await expectStaged({ [A]: '^1.0.0' }, { update: true });
  });
});

describe('[04 §9.5] what a `sync` compares with', () => {
  it('[04 §11] `next`: back to what `current` holds, it is built again and replaces `next`', async () => {
    await has('current', 'gen-0007', { [A]: '1.0.0' });
    await has('next', 'gen-0008', { [B]: '1.0.0' });

    const gen = await expectStaged({ [A]: '1.0.0' });

    expect((await fx.contents(gen)).manifest).toEqual([A]);
    expect((await fx.pointers()).current).toBe('gen-0007');
  });

  it('[04 §11] `current`, when `next` would be refused: built from `packages`, `unchanged`', async () => {
    await has('current', 'gen-0007', { [A]: '1.0.0' });
    await has('next', 'gen-0008', { [A]: '^1.0.0' });
    await breakGeneration('gen-0008');

    await expectUnchanged({ [A]: '1.0.0' });
  });

  it('[04 §11] `current`, when `next` would be refused: another one, staged', async () => {
    await has('current', 'gen-0007', { [B]: '1.0.0' });
    await has('next', 'gen-0008', { [A]: '^1.0.0' });
    await breakGeneration('gen-0008');

    const gen = await expectStaged({ [A]: '^1.0.0' });

    expect((await fx.contents(gen)).staged).toEqual([pin(A, '1.1.0')]);
  });
});
