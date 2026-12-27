// The `config` reading shows the files as `main` last read them (03 §2.3).
import { writeFile } from 'node:fs/promises';
import type { ControlSnapshot, Issue } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Daemon } from './daemon.js';
import { ApplyHarness, ok, secretEntry, type Entries } from './testing/apply-fixtures.js';
import { HIDDEN, refIn } from './testing/secret-fixtures.js';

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
