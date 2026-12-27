// The `config` reading shows the files as `main` last read them (03 §2.3).
import { rm, writeFile } from 'node:fs/promises';
import type { ControlSnapshot, Issue, Value } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Daemon } from './daemon.js';
import { ApplyHarness, ok, secretEntry, type Entries } from './testing/apply-fixtures.js';
import { revisionName } from './testing/revision-fixtures.js';
import { at as valueAt, HIDDEN, refIn } from './testing/secret-fixtures.js';

let h: ApplyHarness;

beforeEach(async () => {
  h = await ApplyHarness.create();
});

afterEach(async () => {
  await h.dispose();
});

const RUNNING: Entries = { A: ok('a'), B: ok('b') };
const EDITED_A = ok('a', { marker: 'hand' });
/** No `name`, so invalid. */
const BAD = { type: 'module-ok' };
/** `A` changed, `B` removed, an invalid `BAD` added. */
const EDIT: Entries = { A: EDITED_A, BAD };
/** Fails step 3 of 02 §7. */
const BROKEN_MAIN = { keepRevisions: 0 };

async function started(drivers: Entries = RUNNING): Promise<Daemon> {
  await h.writeStatic();
  await h.writeDynamic({ revision: 1, drivers });
  return h.start();
}

/** Edits the dynamic file by hand and reloads, which is rejected. */
async function rejectedReload(daemon: Daemon, drivers: Entries = EDIT): Promise<void> {
  await h.files.writeDynamic({ revision: 1, drivers });
  expect((await daemon.reload()).ok).toBe(false);
}

const config = (): ControlSnapshot['config'] => h.control.snapshot().config;

const issuesOf = (id: string): Issue[] =>
  config().issues.filter(({ path }) => path[0] === 'drivers' && path[1] === id);

const view = (source: string, state: string, entry: unknown) => ({ source, state, entry });

describe('the reading after a rejected reload', () => {
  it('[03 §8] the edited entry is shown with its new body, `active`, at the file revision', async () => {
    const daemon = await started();

    await rejectedReload(daemon);

    expect(config().drivers['A']).toEqual(view('dynamic', 'active', EDITED_A));
    expect(config().revision).toBe(2);
    expect(await h.files.readDynamic()).toMatchObject({ revision: 2 });
  });

  it('[03 §8] an added invalid entry is `left-out`, with its issue', async () => {
    const daemon = await started();

    await rejectedReload(daemon);

    expect(config().drivers['BAD']).toEqual(view('dynamic', 'left-out', BAD));
    expect(issuesOf('BAD')).not.toEqual([]);
  });

  it('[03 §8] a removed entry is not shown', async () => {
    const daemon = await started();

    await rejectedReload(daemon);

    expect(config().drivers).not.toHaveProperty('B');
  });

  it('[03 §8] `instances` is as before, also for the entry no longer shown', async () => {
    const daemon = await started();
    const before = h.control.snapshot().instances;

    await rejectedReload(daemon);

    expect(config().drivers).not.toHaveProperty('B');
    expect(h.control.snapshot().instances).toEqual(before);
    expect(before.map(({ key }) => key)).toContain('drivers.B');
  });

  it('[03 §8] an added valid entry is `left-out` without an issue', async () => {
    const daemon = await started();

    await rejectedReload(daemon, { ...EDIT, NEW: ok('new') });

    expect(config().drivers['NEW']).toEqual(view('dynamic', 'left-out', ok('new')));
    expect(issuesOf('NEW')).toEqual([]);
  });

  it('[03 §2.3] an entry moved by hand to the other file is `left-out`, with the new `source`', async () => {
    const daemon = await started();

    await h.writeStatic({ drivers: { A: ok('a') } });
    await rejectedReload(daemon, { B: ok('b'), BAD });

    expect(config().drivers['A']).toEqual(view('static', 'left-out', ok('a')));
  });

  it.each([
    ['another entry is invalid', {}],
    ['the static file also fails step 3', BROKEN_MAIN],
  ])('[03 §2.3] a left-out entry nobody touched keeps its issue: %s', async (_, main) => {
    const daemon = await started({ ...RUNNING, OLD: BAD });
    const before = issuesOf('OLD');

    await h.writeStatic({}, { main });
    await rejectedReload(daemon, { ...EDIT, OLD: BAD });

    expect(config().drivers['A']?.entry).toEqual(EDITED_A);
    expect(config().drivers['OLD']).toEqual(view('dynamic', 'left-out', BAD));
    expect(before).not.toEqual([]);
    expect(issuesOf('OLD')).toEqual(before);
  });

  it.each([
    ['fixed', { OLD: ok('old') }, view('dynamic', 'left-out', ok('old'))],
    ['removed', {}, undefined],
  ])('[03 §2.3] a left-out entry %s by hand loses its old issue', async (_, old, shown) => {
    const daemon = await started({ ...RUNNING, OLD: BAD });
    expect(issuesOf('OLD')).not.toEqual([]);

    await rejectedReload(daemon, { ...EDIT, ...old });

    expect(config().drivers['OLD']).toEqual(shown);
    expect(issuesOf('OLD')).toEqual([]);
  });

  it('[03 §2.3] an edit of the static file is shown too', async () => {
    await h.writeStatic({ drivers: { S: ok('s') } });
    await h.writeDynamic({ revision: 1, drivers: RUNNING });
    const daemon = await h.start();

    await h.writeStatic({ drivers: { S: ok('s', { marker: 'hand' }) } });
    await rejectedReload(daemon);

    expect(config().drivers['S']).toEqual(view('static', 'active', ok('s', { marker: 'hand' })));
  });

  it('[03 §4] a password typed by hand is a ref, a value no schema describes is `hidden`', async () => {
    const daemon = await started();

    await rejectedReload(daemon, {
      ...EDIT,
      S: secretEntry({ password: 'typed-pa55' }),
      U: { type: 'acme.none', host: 'plain-h0st' },
    });

    expect(() => refIn(config().drivers['S']?.entry['password'])).not.toThrow();
    expect(config().drivers['U']?.entry).toEqual({ type: 'acme.none', host: HIDDEN });
    const reading = JSON.stringify(h.control.snapshot());
    expect(reading).not.toContain('typed-pa55');
    expect(reading).not.toContain('plain-h0st');
  });
});

describe('a file that stops parsing', () => {
  const issueAt = (file: 'static' | 'dynamic'): unknown =>
    expect.objectContaining({ path: [file] });

  it('[03 §8] dynamic, then a rejected reload: `revision` is 0 and the entries stay', async () => {
    const daemon = await started();
    const before = config().drivers;

    await writeFile(h.files.dynamic, 'drivers: {\n');
    expect((await daemon.reload()).ok).toBe(false);

    expect(config().revision).toBe(0);
    expect(config().drivers).toEqual(before);
    expect(config().issues).toContainEqual(issueAt('dynamic'));
  });

  it('[03 §2.3] dynamic, at a start: no dynamic entries', async () => {
    await h.writeStatic({ drivers: { S: ok('s') } });
    await writeFile(h.files.dynamic, 'drivers: {\n');

    await h.start();

    expect(config().revision).toBe(0);
    expect(config().drivers).toEqual({ S: view('static', 'active', ok('s')) });
    expect(config().issues).toContainEqual(issueAt('dynamic'));
  });

  it('[03 §8] static: entries and `revision` stay, its issue is added', async () => {
    const daemon = await started();
    const before = config();

    await h.files.writeDynamic({ revision: 1, drivers: EDIT });
    await h.writeStaticText('main: {\n');
    expect((await daemon.reload()).ok).toBe(false);

    expect(config().revision).toBe(1);
    expect(config().drivers).toEqual(before.drivers);
    expect(config().issues).toContainEqual(issueAt('static'));
  });

  it('[03 §2.3] static, twice: only the latest of its issues is shown, the others stay', async () => {
    const daemon = await started({ ...RUNNING, OLD: BAD });
    const ofEntry = issuesOf('OLD');
    const at = (file: 'static' | 'dynamic'): Issue[] =>
      config().issues.filter(({ path }) => path[0] === file);
    await writeFile(h.files.dynamic, 'drivers: {\n');
    expect((await daemon.reload()).ok).toBe(false);
    const ofDynamic = at('dynamic');

    await h.writeStaticText('main: {\n');
    expect((await daemon.reload()).ok).toBe(false);
    const first = at('static');
    // another error, two lines further down
    await h.writeStaticText('# one\n# two\nmain: [\n');
    const second = await daemon.reload();

    expect(first).toHaveLength(1);
    expect(second.issues).not.toEqual(first);
    expect(at('static')).toEqual(second.issues);
    expect(ofEntry).not.toEqual([]);
    expect(issuesOf('OLD')).toEqual(ofEntry);
    expect(ofDynamic).toHaveLength(1);
    expect(at('dynamic')).toEqual(ofDynamic);
  });
});

describe('a deleted dynamic file', () => {
  const OLD_COPY = { revision: 5, drivers: RUNNING };
  /** A static api that links the dynamic driver `A`: without `A` the config is rejected. */
  const LINKS_A: Entries = { S: ok('s', { drivers: ['A'] }) };

  /** A daemon at revision 5 whose dynamic file is then deleted. */
  async function deleted(apis: Entries = {}): Promise<Daemon> {
    await h.writeStatic({ apis });
    await h.writeDynamic(OLD_COPY);
    const daemon = await h.start();
    await rm(h.files.dynamic);
    return daemon;
  }

  /** The newest copy is there, the dynamic file is not, before any daemon runs. */
  async function deletedBeforeStart(apis: Entries = {}): Promise<void> {
    await h.writeStatic({ apis });
    await h.files.writeRevision(OLD_COPY.revision, OLD_COPY);
  }

  const idsIn = (content: Value, section: 'drivers' | 'apis'): string[] =>
    Object.keys(valueAt(content, section) ?? {});

  /** The empty file is revision 6, with its copy; the copy of 5 is kept. */
  async function expectEmptyRevision6(): Promise<void> {
    expect(await h.files.revisionNames()).toEqual([revisionName(5), revisionName(6)]);
    for (const content of [await h.files.readDynamic(), await h.files.readRevision(6)]) {
      expect(content).toMatchObject({ revision: 6 });
      expect(idsIn(content, 'drivers')).toEqual([]);
      expect(idsIn(content, 'apis')).toEqual([]);
    }
    expect(await h.files.readRevision(5)).toEqual(OLD_COPY);
  }

  it('[03 §5.1] reload: an empty file under a new revision, with its copy', async () => {
    const daemon = await deleted();

    expect(await daemon.reload()).toMatchObject({ ok: true });

    await expectEmptyRevision6();
  });

  it('[03 §2.3] reload: `config` shows the new revision and no dynamic entries', async () => {
    const daemon = await deleted();

    await daemon.reload();

    expect(config().revision).toBe(6);
    expect(config().drivers).toEqual({});
    expect(config().apis).toEqual({});
  });

  it('[03 §5.1] start: the same file, copy and reading', async () => {
    await deletedBeforeStart();

    await h.start();

    await expectEmptyRevision6();
    expect(config().revision).toBe(6);
    expect(config().drivers).toEqual({});
    expect(config().apis).toEqual({});
  });

  it('[03 §5.1] a rejected reload writes them too', async () => {
    const daemon = await deleted(LINKS_A);

    expect((await daemon.reload()).ok).toBe(false);

    await expectEmptyRevision6();
    expect(config().revision).toBe(6);
    expect(config().drivers).toEqual({});
    expect(Object.keys(config().apis)).toEqual(['S']);
  });

  it('[03 §5.1] a rejected start writes the file and the copy too', async () => {
    await deletedBeforeStart(LINKS_A);

    await expect(h.start()).rejects.toThrow('not started');

    await expectEmptyRevision6();
  });

  it.each([
    ['an accepted', {}, true],
    ['a rejected', LINKS_A, false],
  ])(
    '[03 §5.1] the reload after %s one makes no further revision',
    async (_, apis: Entries, accepted) => {
      const daemon = await deleted(apis);
      expect((await daemon.reload()).ok).toBe(accepted);
      await expectEmptyRevision6();
      const before = await h.configFiles();

      expect((await daemon.reload()).ok).toBe(accepted);

      expect(await h.configFiles()).toEqual(before);
      expect(config().revision).toBe(6);
    },
  );

  it('[03 §8] a rollback to the revision before the deletion brings the entries back', async () => {
    const daemon = await deleted();
    await daemon.reload();
    expect(config().revision).toBe(6);
    // `rollback` applies the entries of the kept revision as the candidate (03 §3.3)
    expect(await h.files.readRevision(5)).toEqual(OLD_COPY);

    expect(await h.applied({ drivers: { set: RUNNING } })).toMatchObject({ revision: 7 });

    expect(await h.files.readDynamic()).toMatchObject({ revision: 7, drivers: RUNNING });
    expect(config().drivers).toEqual({
      A: view('dynamic', 'active', ok('a')),
      B: view('dynamic', 'active', ok('b')),
    });
  });
});
