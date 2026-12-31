import { access, mkdir, readFile, realpath, symlink, writeFile } from 'node:fs/promises';
import { basename, dirname, join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { BuiltGeneration, BuiltInstall } from './built-generation.js';
import {
  createStageFixture,
  pin,
  pluginBlock,
  type StageFixture,
} from './testing/stage-fixtures.js';

const A = '@acme/a';
const B = '@bee/b';
const C = '@cat/c';

let fx: StageFixture;

beforeEach(async () => {
  fx = await createStageFixture();
  fx.publish('crc', '4.3.2');
  fx.publish(A, '1.0.0', { kapsle: pluginBlock('acme'), files: { 'cli.js': '// a' } });
  fx.publish(A, '1.1.0', { kapsle: pluginBlock('acme'), publisher: 'acme-bot' });
  fx.publish(B, '1.0.0', { kapsle: pluginBlock('bee'), dependencies: { crc: '^4.0.0' } });
  fx.publish(C, '1.0.0', { kapsle: pluginBlock('cat') });
});
afterEach(() => fx.dispose());

/** `previous` → gen-0006 with A, `current` → gen-0007 with `specs`. */
async function running(...specs: readonly string[]): Promise<void> {
  await fx.generation('gen-0006', [`${A}@1.0.0`]);
  await fx.generation('gen-0007', specs);
  await fx.link('previous', 'gen-0006');
  await fx.link('current', 'gen-0007');
}

/** `next` → gen-0008 with `specs`. */
async function stage(...specs: readonly string[]): Promise<void> {
  await fx.generation('gen-0008', specs);
  await fx.link('next', 'gen-0008');
}

const STAGED = { ok: true, outcome: 'staged' };

/** One of each change of a generation that holds A 1.0.0 and B. */
const changes: readonly (readonly [string, () => Promise<unknown>])[] = [
  ['an install', () => fx.install(C)],
  ['an update', () => fx.install({ npm: { name: A, version: '1.1.0' } })],
  ['a removal', () => fx.uninstall(A)],
];

describe('[04 §9.2] the next generation', () => {
  it('[04 §11] an install builds in `.building-NNNN` and stages a whole `gen-NNNN`', async () => {
    await running(`${A}@1.0.0`);

    expect(await fx.install(B)).toMatchObject(STAGED);

    const gen = await fx.staged();
    expect(gen).toMatch(/^gen-\d{4}$/);
    expect(await fx.contents(gen)).toEqual({
      manifest: [A, B],
      locked: [pin(A, '1.0.0'), pin(B, '1.0.0')],
      modules: [`${A}@1.0.0`, `${B}@1.0.0`, 'crc@4.3.2'],
      staged: [pin(A, '1.0.0'), pin(B, '1.0.0')],
    });
    expect(await fx.entries()).toEqual(
      ['current', 'gen-0006', 'gen-0007', gen, 'next', 'previous'].sort(),
    );
    const dirs = fx.npm.runs.map(({ dir }) => dir);
    expect(dirs.map(dirname)).toEqual([fx.pluginsDir]);
    expect(dirs.map((dir) => basename(dir))).toEqual([expect.stringMatching(/^\.building-\d{4}$/)]);
  });

  it('[04 §9.2] the first install, in a state dir without `plugins/`', async () => {
    expect(await fx.install(C)).toMatchObject(STAGED);

    const gen = await fx.staged();
    expect(await fx.pointers()).toEqual({ current: undefined, next: gen, previous: undefined });
    expect(await fx.contents(gen)).toMatchObject({
      modules: [`${C}@1.0.0`],
      staged: [pin(C, '1.0.0')],
    });
  });

  it('[04 §9.2] is built from a copy of `current` when nothing is staged', async () => {
    await running(`${A}@1.0.0`);
    // a file npm would not write again
    const mark = join('node_modules', A, 'mark');
    await writeFile(join(fx.pluginsDir, 'gen-0007', mark), 'copied');

    await fx.install(C);

    const gen = await fx.staged();
    expect(await readFile(join(fx.pluginsDir, gen, mark), 'utf8')).toBe('copied');
    expect((await fx.contents(gen)).manifest).toEqual([A, C]);
  });

  it.each<[string, () => Promise<unknown>, string[]]>([
    ['an install', () => fx.install(C), [A, B, C]],
    ['a removal', () => fx.uninstall(B), [A]],
  ])(
    '[04 §9.2] %s is built from a copy of `next` when one is staged; that one is unchanged',
    async (_what, change, names) => {
      await running(`${A}@1.0.0`);
      await stage(`${A}@1.0.0`, `${B}@1.0.0`);
      const before = await fx.snapshot('gen-0008');

      expect(await change()).toMatchObject(STAGED);

      const gen = await fx.staged();
      expect(gen).not.toBe('gen-0008');
      expect((await fx.contents(gen)).manifest).toEqual(names);
      expect(await fx.snapshot('gen-0008')).toEqual(before);
    },
  );

  it.each(changes)('[04 §11] %s never writes `current` or `previous`', async (_what, change) => {
    await running(`${A}@1.0.0`, `${B}@1.0.0`);
    const kept = ['current', 'gen-0007', 'previous', 'gen-0006'];
    const look = () => Promise.all(kept.map((entry) => fx.snapshot(entry)));
    const before = await look();

    expect(await change()).toMatchObject(STAGED);

    expect(await look()).toEqual(before);
  });

  it.each(['.building-0008', '.building-0010'])(
    '[04 §9.2] takes no name of an existing `gen-*`, with a left-over `%s`, which stays',
    async (leftOver) => {
      await running(`${A}@1.0.0`);
      // no pointer targets it, as after a discard
      await fx.generation('gen-0009', [`${B}@1.0.0`]);
      await mkdir(join(fx.pluginsDir, leftOver));
      await writeFile(join(fx.pluginsDir, leftOver, 'package.json'), '{ "dep');
      const before = await fx.snapshot();

      expect(await fx.install(C)).toMatchObject(STAGED);

      const gen = await fx.staged();
      expect(['gen-0006', 'gen-0007', 'gen-0009']).not.toContain(gen);
      expect(await fx.snapshot()).toEqual(expect.arrayContaining([...before]));
      expect((await fx.contents(gen)).manifest).toEqual([A, C]);
    },
  );

  it('[04 §9.2] a relative link in node_modules points into the copy', async () => {
    await running(`${A}@1.0.0`);
    // as npm links the `bin` of a package
    const bin = join('node_modules', '.bin');
    await mkdir(join(fx.pluginsDir, 'gen-0007', bin));
    await symlink(`../${A}/cli.js`, join(fx.pluginsDir, 'gen-0007', bin, 'a'));

    await fx.install(C);

    const root = await realpath(join(fx.pluginsDir, await fx.staged()));
    expect(await realpath(join(root, bin, 'a'))).toBe(join(root, 'node_modules', A, 'cli.js'));
  });
});

describe('[04 §9.2] a removal', () => {
  it('[04 §9.2] stages a generation without the package; the others stay', async () => {
    await running(`${A}@1.0.0`, `${B}@1.0.0`);

    expect(await fx.uninstall(A)).toMatchObject(STAGED);

    expect(await fx.contents(await fx.staged())).toEqual({
      manifest: [B],
      locked: [pin(B, '1.0.0')],
      modules: [`${B}@1.0.0`, 'crc@4.3.2'],
      staged: [pin(B, '1.0.0')],
    });
  });

  it('[04 §9.2] of the only package is staged, and `staged.json` names no package', async () => {
    await running(`${A}@1.0.0`);

    expect(await fx.uninstall(A)).toMatchObject(STAGED);

    expect(await fx.contents(await fx.staged())).toEqual({
      manifest: [],
      locked: [],
      modules: [],
      staged: [],
    });
  });
});

describe('[04 §9.2] staged.json', () => {
  it.each([
    ['an install', () => fx.install(C), [pin(A, '1.0.0'), pin(B, '1.0.0'), pin(C, '1.0.0')]],
    [
      'an update',
      () => fx.install({ npm: { name: A, version: '1.1.0' } }),
      [pin(A, '1.1.0'), pin(B, '1.0.0')],
    ],
    ['a removal', () => fx.uninstall(A), [pin(B, '1.0.0')]],
  ])(
    '[04 §9.2] after %s: every direct package as in the lock, no transitive one',
    async (_what, change, expected) => {
      await running(`${A}@1.0.0`, `${B}@1.0.0`);

      await change();

      const { staged, locked, modules } = await fx.contents(await fx.staged());
      expect(staged).toEqual(expected);
      expect(locked).toEqual(expected);
      expect(modules).toContain('crc@4.3.2');
    },
  );
});

describe('[03 §2.5] the result, and the last word of the caller', () => {
  /** What may not differ between a preview and the install: all but the directories. */
  const reported = ({ installed, check, assembly }: BuiltInstall) => ({
    installed,
    check,
    packages: assembly.packages.map((pkg) => ({ ...pkg, root: undefined })),
  });

  it.each<[string, readonly string[] | undefined]>([
    ['nothing staged', undefined],
    ['a staged `next`', [`${A}@1.0.0`, `${B}@1.0.0`]],
  ])(
    '[03 §2.5] with %s, built and then deleted: the result of the install, nothing changed',
    async (_what, next) => {
      await running(`${A}@1.0.0`);
      if (next !== undefined) await stage(...next);
      const before = await fx.snapshot();

      const preview = await fx.install(C, { decide: () => 'discard' });

      expect(preview).toMatchObject({ ok: true, outcome: 'discarded' });
      expect(await fx.snapshot()).toEqual(before);
      const install = await fx.install(C);
      expect(install).toMatchObject(STAGED);
      if (!preview.ok || !install.ok) throw new Error('not built');
      expect(reported(preview.built)).toEqual(reported(install.built));
    },
  );

  it('[03 §2.5] a removal built and then deleted changes nothing', async () => {
    await running(`${A}@1.0.0`);
    await stage(`${A}@1.0.0`, `${B}@1.0.0`);
    const before = await fx.snapshot();

    expect(await fx.uninstall(A, { decide: () => 'discard' })).toMatchObject({
      ok: true,
      outcome: 'discarded',
    });

    expect(await fx.snapshot()).toEqual(before);
  });

  it.each<
    [string, (decide: (built: BuiltGeneration) => Promise<'stage'>) => Promise<unknown>, string]
  >([
    ['an install', (decide) => fx.install(C, { decide }), C],
    ['a removal', (decide) => fx.uninstall(A, { decide }), B],
  ])(
    '[04 §9.3] %s: the caller gets the whole generation and its assembly before `next` moves',
    async (_what, change, present) => {
      await running(`${A}@1.0.0`, `${B}@1.0.0`);
      await stage(`${A}@1.0.0`, `${B}@1.0.0`);
      let asked = 0;

      const result = await change(async ({ dir, assembly }) => {
        asked += 1;
        expect((await fx.pointers()).next).toBe('gen-0008');
        await access(join(dir, 'package-lock.json'));
        const found = assembly.packages.find(({ name }) => name === present);
        expect(found).toMatchObject({ source: 'user', status: 'active' });
        expect(found?.root).toBe(join(dir, 'node_modules', present));
        await access(join(dir, 'node_modules', present, 'package.json'));
        return 'stage';
      });

      expect(result).toMatchObject(STAGED);
      expect(asked).toBe(1);
      expect(await fx.staged()).not.toBe('gen-0008');
    },
  );

  it('[03 §2.5] has name, version, integrity and the publisher of the registry', async () => {
    const result = await fx.install({ npm: { name: A, version: '1.1.0' } });

    expect(result).toMatchObject({ built: { check: { status: 'active' } } });
    expect(result).toHaveProperty('built.installed', {
      ...pin(A, '1.1.0'),
      publisher: 'acme-bot',
    });
  });

  it('[03 §2.5] has no publisher when the registry names none', async () => {
    expect(await fx.install(C)).toHaveProperty('built.installed', pin(C, '1.0.0'));
  });
});
