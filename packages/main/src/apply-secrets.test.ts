import type { Entry, Value } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { ApplyHarness, ok, secretEntry } from './testing/apply-fixtures.js';
import type { Changes, Entries } from './testing/apply-fixtures.js';
import { at, HIDDEN, ref, refIn } from './testing/secret-fixtures.js';

let h: ApplyHarness;

beforeEach(async () => {
  h = await ApplyHarness.create();
});

afterEach(async () => {
  await h.dispose();
});

const owned = (value: string, id = 'A') => ({ owner: `drivers.${id}`, value });
const set = (drivers: Entries): Changes => ({ drivers: { set: drivers } });

/** As a revision copy holds it: nothing of a `module-gone` entry is shown (03 §4). */
const copied = (entry: Entry): Entry =>
  entry.type === 'module-gone' ? { type: entry.type, password: HIDDEN } : entry;

/** The dynamic drivers, with `r1` of `A` in the secrets file. */
async function started(drivers: Entries): Promise<void> {
  const copy = Object.fromEntries(Object.entries(drivers).map(([id, e]) => [id, copied(e)]));
  await h.writeStatic();
  await h.writeDynamic({ revision: 1, drivers }, { revision: 1, drivers: copy });
  await h.files.writeSecrets({ r1: owned('stored-pa55') });
  await h.start();
}

const A = secretEntry({ password: ref('r1') });

const inFile = async (...path: string[]): Promise<Value | undefined> =>
  at(await h.files.readDynamic(), 'drivers', ...path);

const missing = (id: string): unknown =>
  expect.objectContaining({ path: ['drivers', id, 'password'], code: 'sensitive-missing' });

describe('apply: secrets', () => {
  it('[03 §8] a ref as read keeps the value', async () => {
    await started({ A });

    await h.applied(set({ A: { ...A, host: 'nas' } }));

    expect(await inFile('A', 'password')).toEqual(ref('r1'));
    expect(await h.files.readSecrets()).toEqual({ r1: owned('stored-pa55') });
    expect(h.got('A', 'commitReload')).toEqual([
      expect.objectContaining({ host: 'nas', password: 'stored-pa55' }),
    ]);
  });

  it('[03 §8] a plain value gets a new ref; the instance gets the value', async () => {
    await started({ A });

    await h.applied(
      set({
        A: secretEntry({ password: 'new-pa55' }),
        B: secretEntry({ password: 'other-pa55', net: { password: 'net-pa55' } }),
      }),
    );

    const refs = [
      refIn(await inFile('A', 'password')),
      refIn(await inFile('B', 'password')),
      refIn(await inFile('B', 'net', 'password')),
    ];
    expect(refs[0]).not.toBe('r1');
    const secrets = await h.files.readSecrets();
    expect(refs.map((name) => secrets[name])).toEqual([
      owned('new-pa55'),
      owned('other-pa55', 'B'),
      owned('net-pa55', 'B'),
    ]);
    expect(h.got('A', 'commitReload')).toEqual([expect.objectContaining({ password: 'new-pa55' })]);
    expect(h.got('B')).toEqual([expect.objectContaining({ password: 'other-pa55' })]);
    const files = await h.configFiles();
    for (const [name, content] of Object.entries(files)) {
      if (name === 'config.secrets.yaml') continue;
      expect(content).not.toMatch(/(new|other|net)-pa55/);
    }
  });

  it('[03 §8] a left-out optional member is removed', async () => {
    await started({ A });

    await h.applied(set({ A: secretEntry() }));

    expect(await inFile('A')).toEqual(secretEntry());
    const [config, ...more] = h.got('A', 'commitReload');
    expect(more).toEqual([]);
    expect(config).toBeDefined();
    expect(config).not.toHaveProperty('password');
  });

  it.each([
    ['of another entry', ref('r1')],
    ['that is unknown', ref('nope')],
  ])('[03 §8] a ref %s is `sensitive-missing`', async (_what, password) => {
    await started({ A });
    const files = await h.configFiles();

    expect(await h.refused(set({ B: secretEntry({ password }) }))).toContainEqual(missing('B'));

    expect(await h.configFiles()).toEqual(files);
  });

  it('[03 §8] an apply of another entry leaves a `hidden` value in the file', async () => {
    const gone = { type: 'module-gone', password: 'typed-pa55' };
    await h.writeStatic();
    await h.writeDynamic(
      { revision: 1, drivers: { GONE: gone } },
      { revision: 1, drivers: { GONE: { type: 'module-gone', password: HIDDEN } } },
    );
    await h.start();

    await h.applied(set({ NEW: ok('new') }));

    expect(await inFile('GONE')).toEqual(gone);
    expect(at(await h.files.readRevision(2), 'drivers', 'GONE', 'password')).toEqual(HIDDEN);
  });

  it('[03 §8] a changed entry: `hidden` at the same place takes the value of the file', async () => {
    await started({ A: secretEntry({ host: 'nas', password: ref('r1') }) });

    await h.applied(set({ A: secretEntry({ host: HIDDEN, password: HIDDEN, net: {} }) }));

    expect(await inFile('A')).toEqual(secretEntry({ host: 'nas', password: ref('r1'), net: {} }));
    expect(h.got('A', 'commitReload')).toEqual([
      expect.objectContaining({ host: 'nas', password: 'stored-pa55' }),
    ]);
  });

  it.each<[string, Entry, string]>([
    ['under another entry', secretEntry({ password: ref('r1') }), 'B'],
    ['under another `type`', { type: 'module-gone', password: 'typed-pa55' }, 'A'],
    ['where the file has no value', secretEntry(), 'A'],
  ])('[03 §8] `hidden` %s is `sensitive-missing`', async (_what, before, id) => {
    await started({ A: before });
    const files = await h.configFiles();

    const issues = await h.refused(set({ [id]: secretEntry({ password: HIDDEN }) }));

    expect(issues).toContainEqual(missing(id));
    expect(await h.configFiles()).toEqual(files);
  });

  it('[03 §8] no stored or typed secret is in an answer, reading, copy, issue or log', async () => {
    await started({ A, GONE: { type: 'module-gone', password: 'gone-pa55' } });
    const seen: unknown[] = [];
    h.control.onChange((snapshot) => seen.push(snapshot));

    seen.push(await h.validate(set({ B: secretEntry({ password: 'typed-pa55' }) })));
    // refused: the typed value of a bad entry, and one of the wrong kind
    seen.push(
      await h.refused(
        set({
          B: secretEntry({ password: 'refused-pa55', host: 7 }),
          C: secretEntry({ password: ['array-pa55'] }),
        }),
      ),
    );
    seen.push(await h.applied(set({ B: secretEntry({ password: 'applied-pa55' }) })));

    seen.push(h.control.snapshot(), await h.files.readRevision(2));
    const shown = JSON.stringify(seen) + h.stdout;
    for (const secret of ['stored', 'gone', 'typed', 'refused', 'array', 'applied']) {
      expect(shown).not.toContain(`${secret}-pa55`);
    }
  });
});
