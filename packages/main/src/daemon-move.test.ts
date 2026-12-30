/**
 * The move of a newly `sensitive` value (03 §4). The files are those an older plugin version left,
 * with plain values; the daemon starts with a schema that marks them `sensitive`.
 */
import { mkdir, readFile, rm, stat, utimes, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { ControlSnapshot, Entry, Value } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { entrySchema } from './entry-schema.js';
import { ApplyHarness, secretEntry, type Entries } from './testing/apply-fixtures.js';
import { at, HIDDEN, refIn } from './testing/secret-fixtures.js';

let h: ApplyHarness;

beforeEach(async () => {
  h = await ApplyHarness.create();
  await h.writeStatic();
});

afterEach(async () => {
  await h.dispose();
});

const entry = (password: Value, keys: Readonly<Record<string, Value>> = {}): Entry =>
  secretEntry({ password, ...keys });

const owned = (value: string, id = 'A') => ({ owner: `drivers.${id}`, value });

/** The kept copies of revisions 3 and 4, and the dynamic file with the copy of revision 5. */
async function v1(
  drivers: Entries = { A: entry('old-pa55') },
  older: Readonly<Record<number, Entries>> = { 3: drivers, 4: drivers },
): Promise<void> {
  for (const [number, of] of Object.entries(older)) {
    await h.files.writeRevision(Number(number), { revision: Number(number), drivers: of });
  }
  await h.writeDynamic({ revision: 5, drivers });
}

const KEPT = [3, 4, 5];

const text = (path: string): Promise<string> => readFile(path, 'utf8');
const copyTexts = (numbers: readonly number[] = KEPT): Promise<string[]> =>
  Promise.all(numbers.map((number) => text(h.files.revision(number))));

/** A directory where the temp file of a write goes: the write of `path` fails. */
const block = (path: string): Promise<unknown> => mkdir(`${path}.tmp`);
const unblock = (path: string): Promise<void> => rm(`${path}.tmp`, { recursive: true });
const blockCopies = async (numbers: readonly number[] = KEPT): Promise<void> => {
  for (const number of numbers) await block(h.files.revision(number));
};
const unblockCopies = async (numbers: readonly number[] = KEPT): Promise<void> => {
  for (const number of numbers) await unblock(h.files.revision(number));
};

/** The ref of `drivers.<id>.password` in a file. */
const passwordRef = (content: Value, id = 'A'): string =>
  refIn(at(content, 'drivers', id, 'password'));

const fileRef = async (): Promise<string> => passwordRef(await h.files.readDynamic());

const shown = (id = 'A'): Value | undefined =>
  at(h.control.snapshot().config.drivers[id]?.entry, 'password');

const unmoved = (): number[] | undefined => {
  const all = h.control.snapshot().unmoved;
  return all === undefined ? undefined : [...all].sort((a, b) => a - b);
};

/** The file, the copies of `numbers` and the reading hold one ref, and it is that of `value`. */
async function expectMoved(value: string, numbers: readonly number[] = KEPT): Promise<string> {
  const name = await fileRef();
  for (const number of numbers) {
    expect(passwordRef(await h.files.readRevision(number))).toBe(name);
  }
  expect(shown()).toEqual({ $secret: name });
  expect((await h.files.readSecrets())[name]).toEqual(owned(value));
  for (const content of [await text(h.files.dynamic), ...(await copyTexts(numbers))]) {
    expect(content).not.toContain(value);
  }
  return name;
}

async function expectRevisions(numbers: readonly number[], current: number): Promise<void> {
  expect(await h.files.revisionNames()).toEqual(
    numbers.map((number) => `${String(number).padStart(6, '0')}.yaml`),
  );
  expect(await h.files.readDynamic()).toMatchObject({ revision: current });
  for (const number of numbers) {
    expect(await h.files.readRevision(number)).toMatchObject({ revision: number });
  }
}

/** A driver with a `sensitive` member of its own and a nested plugin that has one. */
async function installNested(): Promise<void> {
  const dir = join(h.builtInRoot, 'module-upgraded');
  await mkdir(join(dir, 'dist'), { recursive: true });
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'module-upgraded',
      version: '2.0.0',
      type: 'module',
      kapsle: {
        manifest: 2,
        defines: [{ kind: 'vault-part', path: './dist/kind.js' }],
        contributes: [
          { kind: 'driver', id: 'module-upgraded', path: './dist/index.js' },
          { kind: 'vault-part', id: 'login-part', path: './dist/part.js' },
        ],
      },
    }),
  );
  await writeFile(
    join(dir, 'dist', 'kind.js'),
    `export default {
      kind: 'vault-part', meta: { label: { en: 'Part' } }, nestable: true, guard: (mod) => mod,
    };\n`,
  );
  await writeFile(
    join(dir, 'dist', 'part.js'),
    `export default ({ Values }) => ({
      meta: { label: { en: 'Login' } },
      config: Values.struct({ token: Values.string({ sensitive: true }) }),
    });\n`,
  );
  await writeFile(
    join(dir, 'dist', 'index.js'),
    `export default ({ Values }) => ({
      meta: { label: { en: 'Upgraded' } },
      config: Values.struct({ part: Values.plugin('vault-part') }),
      isConfigEqual: () => false,
      createInstance: () => ({ configure() {}, start() {}, drain() {}, stop() {} }),
    });\n`,
  );
}

describe('the move', () => {
  it('[03 §8] after a start the file, the copies and the reading hold one ref', async () => {
    await v1();

    await h.start();

    await expectMoved('old-pa55');
    expect((await stat(h.files.secrets)).mode & 0o777).toBe(0o600);
    expect(unmoved()).toBeUndefined();
  });

  it('[03 §8] in a nested config too: the same, one ref', async () => {
    await installNested();
    const nested = {
      type: 'module-upgraded',
      part: { use: 'login-part', config: { token: 'part-pa55' } },
    };
    await v1({ A: nested });

    await h.start();

    const tokenRef = (content: Value | undefined) => refIn(at(content, 'part', 'config', 'token'));
    const name = tokenRef(at(await h.files.readDynamic(), 'drivers', 'A'));
    for (const number of KEPT) {
      expect(tokenRef(at(await h.files.readRevision(number), 'drivers', 'A'))).toBe(name);
    }
    expect(tokenRef(h.control.snapshot().config.drivers['A']?.entry)).toBe(name);
    expect((await h.files.readSecrets())[name]).toEqual(owned('part-pa55'));
    expect(h.got('A')).toMatchObject([{ part: { config: { token: 'part-pa55' } } }]);
  });

  it('[03 §4] it is done before anything is spawned; the instance gets the value', async () => {
    await v1({ A: entry('old-pa55') });

    const starting = h.start();
    const spawn = h.runners.spawn.bind(h.runners);
    const atSpawn: Promise<string[]>[] = [];
    h.runners.spawn = (...args) => {
      atSpawn.push(
        Promise.all([text(h.files.dynamic), ...KEPT.map((n) => text(h.files.revision(n)))]),
      );
      return spawn(...args);
    };
    await starting;

    expect(atSpawn.length).toBeGreaterThan(0);
    expect((await Promise.all(atSpawn)).flat().join()).not.toContain('old-pa55');
    expect(h.got('A')).toEqual([expect.objectContaining({ password: 'old-pa55' })]);
  });

  it('[03 §8] no new revision: none is added, dropped or renumbered', async () => {
    await v1();

    await h.start();

    await expectMoved('old-pa55');
    await expectRevisions(KEPT, 5);
    expect(h.revision).toBe(5);
  });

  it('[03 §4] a copy keeps its modification time, the `at` of `revisions`', async () => {
    await v1();
    const times = KEPT.map((number) => new Date(Date.UTC(2025, 0, number)));
    for (const [index, number] of KEPT.entries()) {
      const time = times[index] ?? new Date(0);
      await utimes(h.files.revision(number), time, time);
    }

    await h.start();

    await expectMoved('old-pa55');
    const after = await Promise.all(KEPT.map((number) => stat(h.files.revision(number))));
    expect(after.map(({ mtime }) => mtime)).toEqual(times);
  });

  it('[03 §8] a copy with another value gets another ref', async () => {
    const now = { A: entry('new-pa55') };
    await v1(now, { 3: { A: entry('old-pa55') }, 4: now });

    await h.start();

    const name = await expectMoved('new-pa55', [4, 5]);
    const old = passwordRef(await h.files.readRevision(3));
    expect(old).not.toBe(name);
    expect((await h.files.readSecrets())[old]).toEqual(owned('old-pa55'));
    expect(await text(h.files.revision(3))).not.toContain('old-pa55');
  });

  it('[03 §8] an entry only an old copy has is moved too; its secret is kept', async () => {
    const now = { A: entry('old-pa55') };
    await v1(now, { 3: { ...now, B: entry('gone-pa55') }, 4: now });

    await h.start();

    const name = passwordRef(await h.files.readRevision(3), 'B');
    expect((await h.files.readSecrets())[name]).toEqual(owned('gone-pa55', 'B'));
    expect(await text(h.files.revision(3))).not.toContain('gone-pa55');
  });

  it('[03 §4] a dynamic file that does not parse: the copies are moved all the same', async () => {
    await v1();
    const broken = 'drivers: { A: { password: old-pa55\n';
    await writeFile(h.files.dynamic, broken);

    await h.start();

    const name = passwordRef(await h.files.readRevision(5));
    for (const number of KEPT) {
      expect(passwordRef(await h.files.readRevision(number))).toBe(name);
    }
    expect((await h.files.readSecrets())[name]).toEqual(owned('old-pa55'));
    expect((await copyTexts()).join()).not.toContain('old-pa55');
    expect(await text(h.files.dynamic)).toBe(broken);
  });

  it("[03 §8] a rollback to an old copy gives the instance that copy's value", async () => {
    const now = { A: entry('new-pa55') };
    await v1(now, { 3: { A: entry('old-pa55') }, 4: now });
    await h.start();
    expect(await text(h.files.revision(3))).not.toContain('old-pa55');
    const drivers = z
      .record(z.string(), entrySchema)
      .parse(at(await h.files.readRevision(3), 'drivers'));

    // 03 §3.3: a rollback applies the copy's entries as the whole candidate
    const result = await h.control.apply({ revision: 5, drivers, apis: {} }, h.revision);

    expect(result).toMatchObject({ outcome: 'applied', revision: 6 });
    await h.reached('done', 6);
    expect(h.got('A', 'commitReload')).toEqual([expect.objectContaining({ password: 'old-pa55' })]);
  });

  it('[03 §8] a hand edit in the same file: one new revision', async () => {
    await v1();
    await h.files.writeDynamic({
      revision: 5,
      drivers: { A: entry('old-pa55', { host: 'edited' }) },
    });

    await h.start();

    await expectRevisions([3, 4, 5, 6], 6);
    await expectMoved('old-pa55', [3, 4, 5, 6]);
    expect(await h.files.readRevision(6)).toMatchObject({ drivers: { A: { host: 'edited' } } });
  });

  it('[03 §5.1] a second start after the move makes no new revision', async () => {
    await v1();
    const first = await h.start();
    await expectMoved('old-pa55');
    await first.stop();
    const before = await h.configFiles();

    await h.start();

    expect(await h.configFiles()).toEqual(before);
    expect(h.got('A')).toEqual([expect.objectContaining({ password: 'old-pa55' })]);
  });
});

describe('the move stopped part way', () => {
  it('[03 §5.2] the secrets write fails: the file and the copies are not rewritten', async () => {
    await v1();
    const before = [await text(h.files.dynamic), ...(await copyTexts())];
    await block(h.files.secrets);

    await h.start();

    expect([await text(h.files.dynamic), ...(await copyTexts())]).toEqual(before);
    expect(unmoved()).toEqual(KEPT);
  });

  it('[03 §5.2] the file write fails: no copy is rewritten', async () => {
    await v1();
    const before = await copyTexts();
    await block(h.files.dynamic);

    await h.start();

    expect(Object.values(await h.files.readSecrets())).toContainEqual(owned('old-pa55'));
    expect(await copyTexts()).toEqual(before);
    expect(unmoved()).toEqual(KEPT);
  });

  it.each([
    ['the secrets file', () => h.files.dynamic],
    ['the dynamic file', undefined],
  ] as const)(
    '[03 §8] stopped after %s: the next start finishes, with no new revision',
    async (_what, failing) => {
      await v1();
      if (failing === undefined) await blockCopies();
      else await block(failing());
      const first = await h.start();
      await first.stop();
      const before = failing === undefined ? await fileRef() : undefined;
      if (failing === undefined) await unblockCopies();
      else await unblock(failing());

      await h.start();

      const name = await expectMoved('old-pa55');
      // the copies take the ref the file has
      if (before !== undefined) expect(name).toBe(before);
      await expectRevisions(KEPT, 5);
      expect(unmoved()).toBeUndefined();
    },
  );

  it('[03 §8] stopped between two copies: the next start finishes with the same ref', async () => {
    await v1();
    await blockCopies([4]);
    const first = await h.start();
    const name = await fileRef();
    expect(await text(h.files.revision(4))).toContain('old-pa55');
    expect((await copyTexts([3, 5])).some((copy) => !copy.includes('old-pa55'))).toBe(true);
    await first.stop();
    await unblockCopies([4]);

    await h.start();

    expect(await expectMoved('old-pa55')).toBe(name);
    await expectRevisions(KEPT, 5);
  });
});

describe('a value that cannot be stored', () => {
  const typed = { A: entry(918273645) };

  it('[03 §8] a number for a string stays in the file; `hidden` in reading and copies', async () => {
    await v1(typed);

    await h.start();

    expect(at(await h.files.readDynamic(), 'drivers', 'A', 'password')).toBe(918273645);
    expect(h.control.snapshot().config.issues).toContainEqual(
      expect.objectContaining({ path: ['drivers', 'A', 'password'] }),
    );
    expect(shown()).toEqual(HIDDEN);
    for (const number of KEPT) {
      expect(at(await h.files.readRevision(number), 'drivers', 'A', 'password')).toEqual(HIDDEN);
    }
    expect(unmoved()).toBeUndefined();
  });

  it('[03 §8] a second start makes no new revision', async () => {
    await v1(typed);
    const first = await h.start();
    await expectRevisions(KEPT, 5);
    expect((await copyTexts()).join()).not.toContain('918273645');
    await first.stop();
    const before = await h.configFiles();

    await h.start();

    expect(await h.configFiles()).toEqual(before);
  });
});

describe('a move that fails', () => {
  it('[03 §4] the daemon starts, the instance gets the value, `main` logs an error', async () => {
    await v1();
    await block(h.files.secrets);

    await h.start();

    expect(h.got('A')).toEqual([expect.objectContaining({ password: 'old-pa55' })]);
    expect(h.stdout).toContain('"level":"error"');
  });

  const failures = [
    ['the secrets file', () => block(h.files.secrets), KEPT],
    ['the copies', () => blockCopies(), KEPT],
    ['one copy', () => blockCopies([4]), undefined],
  ] as const;

  it.each(failures)(
    '[03 §8] a failed write of %s: the reading shows `hidden`',
    async (_what, fail) => {
      await v1();
      await fail();

      await h.start();

      // a ref of the file is shown as it is: only a plain value is `hidden`
      const inFile = at(await h.files.readDynamic(), 'drivers', 'A', 'password');
      expect(shown()).toEqual(inFile === 'old-pa55' ? HIDDEN : inFile);
    },
  );

  it.each(failures)(
    '[03 §8] a failed write of %s: `unmoved` names the copies that hold the value',
    async (_what, fail, all) => {
      await v1();
      await fail();

      await h.start();

      const copies = await copyTexts();
      const holding = KEPT.filter((_number, index) => copies[index]?.includes('old-pa55'));
      expect(holding.length).toBeGreaterThan(0);
      if (all !== undefined) expect(holding).toEqual(all);
      expect(unmoved()).toEqual(holding);
    },
  );

  it('[03 §4] a reload that still cannot write: `unmoved` stays, no new revision', async () => {
    await v1();
    await block(h.files.secrets);
    const daemon = await h.start();

    expect(await daemon.reload()).toMatchObject({ ok: true });

    expect(unmoved()).toEqual(KEPT);
    expect(shown()).toEqual(HIDDEN);
    await expectRevisions(KEPT, 5);
  });

  it('[03 §8] a reload that can write finishes the move; `onChange` fires', async () => {
    await v1();
    await block(h.files.secrets);
    const daemon = await h.start();
    const pushed: ControlSnapshot[] = [];
    h.control.onChange((snapshot) => pushed.push(snapshot));
    await unblock(h.files.secrets);

    expect(await daemon.reload()).toMatchObject({ ok: true });

    await expectMoved('old-pa55');
    await expectRevisions(KEPT, 5);
    expect(unmoved()).toBeUndefined();
    await vi.waitFor(() => {
      expect(pushed.at(-1)).toBeDefined();
      expect(pushed.at(-1)?.unmoved).toBeUndefined();
    });
  });

  it.each([
    ['the secrets file', () => block(h.files.secrets)],
    ['the copies', () => blockCopies()],
  ] as const)(
    '[03 §4] while a write of %s fails, the copy of an apply does not hold the value',
    async (_what, fail) => {
      await v1();
      await fail();
      await h.start();

      await h.applied({ drivers: { set: { B: secretEntry({ host: 'b' }) } } });

      expect(await h.files.readRevision(6)).toMatchObject({ drivers: { B: { host: 'b' } } });
      expect(await text(h.files.revision(6))).not.toContain('old-pa55');
      expect(unmoved()).toEqual(KEPT);
    },
  );
});

describe('a left-out entry the move rewrites', () => {
  /** `BAD` is left out for its `host`; it has a value to move all the same. */
  const bad = (host = 5): Entry => entry('bad-pa55', { host });

  /** Starts with a move that fails, then lets the secrets file be written again. */
  async function startUnmoved(): Promise<Awaited<ReturnType<ApplyHarness['start']>>> {
    await v1({ A: entry('old-pa55'), BAD: bad() });
    await block(h.files.secrets);
    const daemon = await h.start();
    expect(h.control.snapshot().config.drivers['BAD']).toMatchObject({ state: 'left-out' });
    await unblock(h.files.secrets);
    return daemon;
  }

  /** A hand edit while the file still holds the plain values. */
  const editUnmoved = (a: Readonly<Record<string, Value>>, b: Entry = bad()): Promise<void> =>
    h.files.writeDynamic({ revision: 5, drivers: { A: entry('old-pa55', a), BAD: b } });

  /** `BAD` is still left out, and an apply of `A` goes through. */
  async function expectNotBlocked(): Promise<void> {
    expect(h.control.snapshot().config.drivers['BAD']).toMatchObject({ state: 'left-out' });
    const a = h.control.snapshot().config.drivers['A']?.entry;
    if (a === undefined) throw new Error('no entry A');

    const result = await h.apply({ drivers: { set: { A: { ...a, host: 'applied' } } } });

    expect(result).toMatchObject({ outcome: 'applied' });
  }

  it('[02 §7.1] it does not reject the reload that moves it and reads a hand edit', async () => {
    const daemon = await startUnmoved();
    await editUnmoved({ host: 'edited' });

    expect(await daemon.reload()).toMatchObject({ ok: true });

    expect(unmoved()).toBeUndefined();
    await expectNotBlocked();
  });

  it('[02 §7.1] nor a reload after the one that moved it was rejected', async () => {
    const daemon = await startUnmoved();
    await editUnmoved({ host: 7 });
    expect(await daemon.reload()).toMatchObject({ ok: false });
    expect(unmoved()).toBeUndefined();
    const moved = await h.files.readDynamic();
    const drivers = z.record(z.string(), entrySchema).parse(at(moved, 'drivers'));
    const revision = z.number().parse(at(moved, 'revision'));
    await h.files.writeDynamic({
      revision,
      drivers: { ...drivers, A: { ...drivers['A'], type: 'module-secret', host: 'fixed' } },
    });

    expect(await daemon.reload()).toMatchObject({ ok: true });

    await expectNotBlocked();
  });

  it('[02 §7.1] changed by hand in that reload and still invalid, it rejects it', async () => {
    const daemon = await startUnmoved();
    await editUnmoved({}, bad(6));

    const result = await daemon.reload();

    expect(result).toMatchObject({ ok: false });
    expect(result.issues.map(({ path }) => path)).toContainEqual(['drivers', 'BAD', 'host']);
  });

  /**
   * The reload that moves the values reads another `host` of `BAD` and is rejected. Then `BAD` is
   * edited by hand again, with `keys`; without a `password` among them its ref stays.
   */
  async function editAfterRejected(
    keys: Readonly<Record<string, Value>>,
  ): Promise<Awaited<ReturnType<ApplyHarness['start']>>> {
    const daemon = await startUnmoved();
    await editUnmoved({}, bad(6));
    expect(await daemon.reload()).toMatchObject({ ok: false });
    expect(unmoved()).toBeUndefined();
    const moved = await h.files.readDynamic();
    passwordRef(moved, 'BAD');
    const drivers = z.record(z.string(), entrySchema).parse(at(moved, 'drivers'));
    const revision = z.number().parse(at(moved, 'revision'));
    await h.files.writeDynamic({
      revision,
      drivers: { ...drivers, BAD: { ...drivers['BAD'], type: 'module-secret', ...keys } },
    });
    return daemon;
  }

  it('[02 §7.1] edited back after that rejected reload, it stays left out', async () => {
    const daemon = await editAfterRejected({ host: 5 });

    expect(await daemon.reload()).toMatchObject({ ok: true });

    expect(h.control.snapshot().config.drivers['BAD']).toMatchObject({ state: 'left-out' });
  });

  it('[02 §7.1] edited back after that rejected reload, it blocks no apply', async () => {
    const daemon = await editAfterRejected({ host: 5 });
    await daemon.reload();

    await expectNotBlocked();
  });

  it.each([
    ['another invalid `host`', { host: 7 }],
    ['the old `host` and a new password', { host: 5, password: 'new-pa55' }],
  ] as const)(
    '[02 §7.1] given %s after that rejected reload, it rejects the next',
    async (_what, keys) => {
      const daemon = await editAfterRejected(keys);

      const result = await daemon.reload();

      expect(result).toMatchObject({ ok: false });
      expect(result.issues.map(({ path }) => path)).toContainEqual(['drivers', 'BAD', 'host']);
    },
  );
});

describe('what shows the value', () => {
  it.each([
    ['moved', 'old-pa55', () => Promise.resolve()],
    ['not moved, the secrets write fails', 'old-pa55', () => block(h.files.secrets)],
    ['not moved, the copy writes fail', 'old-pa55', () => blockCopies()],
    ['not storable', 918273645, () => Promise.resolve()],
  ] as const)(
    '[03 §8] no reading, issue or log line holds the plain value: %s',
    async (_what, value, fail) => {
      await v1({ A: entry(value) });
      await fail();
      const daemon = await h.start();
      const pushed: ControlSnapshot[] = [h.control.snapshot()];
      h.control.onChange((snapshot) => pushed.push(snapshot));

      await daemon.reload();

      pushed.push(h.control.snapshot());
      expect(JSON.stringify(pushed) + h.stdout).not.toContain(String(value));
    },
  );
});
