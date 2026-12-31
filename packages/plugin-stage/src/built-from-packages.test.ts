// The one rule for `sync` and for drift, and the packages it names (04 §9.5).
import { rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import {
  builtFromPackages,
  type BuiltFromPackages,
  type DeclaredPackages,
} from './built-from-packages.js';
import { pluginBlock } from './testing/stage-fixtures.js';
import {
  createSyncFixture,
  type GenerationFile,
  type SyncFixture,
  type Tarball,
} from './testing/sync-fixtures.js';

const A = '@acme/a';
const B = '@bee/b';
const C = '@cat/c';
const GEN = 'gen-0007';
const FILES: readonly GenerationFile[] = ['staged.json', 'package-lock.json'];

const BUILT = { built: true };
const differs = (...names: readonly string[]) => ({ built: false, kind: 'differs', names });

let fx: SyncFixture;
let tarball: Tarball;
/** An exact version, a range and a tarball; not in the order of their names. */
let packages: DeclaredPackages;

beforeEach(async () => {
  fx = await createSyncFixture();
  fx.publish(A, '1.0.0', { kapsle: pluginBlock('acme') });
  fx.publish(B, '1.4.2', { kapsle: pluginBlock('bee') });
  tarball = await fx.tarball('c.tgz', C, '3.0.0');
  packages = { [C]: tarball.spec, [B]: '^1.4.0', [A]: '1.0.0' };
  await fx.synced(GEN, packages);
});
afterEach(() => fx.dispose());

const check = (declared: DeclaredPackages = packages, gen = GEN): Promise<BuiltFromPackages> =>
  builtFromPackages(join(fx.pluginsDir, gen), declared);

const without = (name: string): DeclaredPackages =>
  Object.fromEntries(Object.entries(packages).filter(([other]) => other !== name));

const stagedPackages = z.array(z.looseObject({ name: z.string() }));
const lockPackages = z.record(z.string(), z.record(z.string(), z.unknown()));

/** Changes the entry of `name` in `staged.json`; `undefined` removes a key. */
const editStaged = (name: string, keys: Readonly<Record<string, unknown>>): Promise<void> =>
  fx.edit(GEN, 'staged.json', (json) => {
    json['packages'] = stagedPackages
      .parse(json['packages'])
      .map((pkg) => (pkg.name === name ? { ...pkg, ...keys } : pkg));
  });

describe('[04 §9.5] built from `packages`', () => {
  it('[04 §9.5] exact version, range and tarball as declared: built, and nothing is written', async () => {
    await fx.link('current', GEN);
    const before = await fx.snapshot();

    expect(await check()).toEqual(BUILT);
    expect(await check(packages, 'current')).toEqual(BUILT);

    expect(await fx.snapshot()).toEqual(before);
  });

  it.each([
    ['another range that the version fits', '^1.4.2'],
    ['the installed version', '1.4.2'],
    ['the same range, written differently', '^1.4'],
  ])('[04 §9.5] declared as %s: that package differs', async (_what, spec) => {
    expect(await check({ ...packages, [B]: spec })).toEqual(differs(B));
  });

  it('[04 §9.5] no `spec`: that package differs', async () => {
    await editStaged(A, { spec: undefined });

    expect(await check()).toEqual(differs(A));
  });

  it('[04 §9.5] a declared package that is missing differs', async () => {
    expect(await check({ ...packages, '@dee/d': '1.0.0' })).toEqual(differs('@dee/d'));
  });

  it('[04 §9.5] a package that is not declared differs', async () => {
    expect(await check(without(B))).toEqual(differs(B));
  });

  it('[04 §9.5] every package that differs is named, sorted', async () => {
    expect(await check({ ...without(C), [B]: '1.4.2', [A]: '^1.0.0' })).toEqual(differs(A, B, C));
  });
});

describe('[04 §9.2] a generation that fails the check of the start', () => {
  it.each([
    ['version', '1.4.3'],
    ['integrity', 'sha512-other'],
  ])('[04 §9.2] another `%s` than in the lock: that package differs', async (key, value) => {
    await editStaged(B, { [key]: value });

    expect(await check()).toEqual(differs(B));
  });

  it('[04 §9.2] a direct dependency only in the lock differs', async () => {
    await fx.edit(GEN, 'staged.json', (json) => {
      json['packages'] = stagedPackages.parse(json['packages']).filter(({ name }) => name !== A);
    });

    expect(await check()).toEqual(differs(A));
    // also when it is not declared
    expect(await check(without(A))).toEqual(differs(A));
  });

  it('[04 §9.2] a package only in `staged.json` differs', async () => {
    await fx.edit(GEN, 'package-lock.json', (json) => {
      const lock = lockPackages.parse(json['packages']);
      const direct = z.record(z.string(), z.string()).parse(lock['']?.['dependencies']);
      const rest = Object.entries(direct).filter(([name]) => name !== A);
      json['packages'] = { ...lock, '': { dependencies: Object.fromEntries(rest) } };
    });

    expect(await check()).toEqual(differs(A));
  });

  it.each(
    FILES.flatMap((file) =>
      [
        ['is missing', undefined],
        ['does not parse', '{ "packages": ['],
        ['has another shape', '{ "packages": 1 }'],
      ].map(([what, text]) => ({ file, what, text })),
    ),
  )('[04 §9.5] `$file` $what: every declared package', async ({ file, text }) => {
    const path = join(fx.pluginsDir, GEN, file);
    if (text === undefined) await rm(path);
    else await writeFile(path, text);

    const reason: unknown = expect.stringContaining(file);
    expect(await check()).toEqual({
      built: false,
      kind: 'unreadable',
      names: [A, B, C],
      reason,
    });
    expect(await check({})).toMatchObject({ built: false });
  });
});

describe('[04 §9.5] a `file:` package', () => {
  it('[04 §9.5] with other bytes under the same path: only that package differs', async () => {
    await fx.tarball('c.tgz', C, '3.0.0', '// other');

    expect(await check()).toEqual(differs(C));
  });

  it('[04 §9.5] that cannot be read: only that package differs', async () => {
    await rm(tarball.path);

    expect(await check()).toEqual(differs(C));
  });
});

describe('[04 §9.5] no packages', () => {
  it('[04 §9.5] no generation yet: every declared package differs, for `{}` it is built', async () => {
    expect(await check(packages, 'current')).toEqual(differs(A, B, C));
    expect(await check({}, 'current')).toEqual(BUILT);
  });

  it('[04 §9.5] `{}`: a generation without packages is built, one with packages differs', async () => {
    await fx.synced('gen-0008', {});

    expect(await check({}, 'gen-0008')).toEqual(BUILT);
    expect(await check({})).toEqual(differs(A, B, C));
  });
});
