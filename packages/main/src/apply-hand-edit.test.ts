// `apply` after a hand edit of the files (03 §3.1, §5.1).
import { rm, writeFile } from 'node:fs/promises';
import type { ApplyResult, ControlSnapshot, Value } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import type { Daemon } from './daemon.js';
import { ApplyHarness, ok, secretEntry, type Entries } from './testing/apply-fixtures.js';
import { revisionName } from './testing/revision-fixtures.js';
import { at, HIDDEN, refIn } from './testing/secret-fixtures.js';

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
/** Fails step 3 of 02 §7. */
const BROKEN_MAIN = { keepRevisions: 0 };
const BROKEN_YAML = 'drivers: {\n';
/** An apply of an entry no edit touches. */
const ADD_C = { drivers: { set: { C: ok('c') } } };

const refusedWith = (rule: string): unknown => ({
  outcome: 'invalid',
  issues: [expect.objectContaining({ path: [], code: 'rule', rule })],
});
const issueOf = (id: string): unknown => {
  const path: unknown = expect.arrayContaining(['drivers', id]);
  return expect.objectContaining({ path });
};

const config = (): ControlSnapshot['config'] => h.control.snapshot().config;

async function started(drivers: Entries = RUNNING): Promise<Daemon> {
  await h.writeStatic();
  await h.writeDynamic({ revision: 1, drivers });
  return h.start();
}

const handEdit = (drivers: Entries): Promise<void> =>
  h.files.writeDynamic({ revision: h.revision, drivers });

const fileDrivers = async (): Promise<Value | undefined> =>
  at(await h.files.readDynamic(), 'drivers');

async function appliedAs(result: ApplyResult): Promise<void> {
  expect(result).toMatchObject({ outcome: 'applied' });
  if (result.outcome === 'applied') await h.reached('done', result.revision);
}

describe('apply after a rejected reload', () => {
  /** `A` changed, `B` removed, an invalid `BAD` added; the reload is rejected. */
  async function rejected(): Promise<void> {
    const daemon = await started();
    await handEdit({ A: EDITED_A, BAD });
    expect((await daemon.reload()).ok).toBe(false);
  }

  it('[03 §8] an apply of another entry is `invalid` with the issue of the added one', async () => {
    await rejected();

    expect(await h.refused(ADD_C)).toContainEqual(issueOf('BAD'));
  });

  it('[03 §8] with the invalid entry removed it is applied; its `plan` has the edit', async () => {
    await rejected();

    const result = await h.applied({ drivers: { ...ADD_C.drivers, remove: ['BAD'] } });

    expect(result.plan).toEqual({
      'drivers.A': 'change',
      'drivers.B': 'stop',
      'drivers.C': 'start',
    });
  });

  it('[03 §8] a rollback to the revision before the edit is applied', async () => {
    await rejected();

    // the content of revision 1 as the whole candidate (03 §3.3)
    const candidate = { revision: h.revision, drivers: RUNNING, apis: {} };
    await appliedAs(await h.control.apply(candidate, h.revision));

    expect(await fileDrivers()).toEqual(RUNNING);
  });

  it('[03 §2.4] an entry left out before, changed by hand and still invalid, is `invalid`', async () => {
    const daemon = await started({ ...RUNNING, OLD: BAD });
    await handEdit({ ...RUNNING, OLD: { ...BAD, port: 7 } });
    expect((await daemon.reload()).ok).toBe(false);

    expect(await h.refused(ADD_C)).toContainEqual(issueOf('OLD'));
  });

  it('[02 §7.1] an entry left out before and edited back stays left out; applied', async () => {
    const daemon = await started({ ...RUNNING, OLD: BAD });
    await handEdit({ ...RUNNING, OLD: { ...BAD, port: 7 } });
    expect((await daemon.reload()).ok).toBe(false);
    await handEdit({ ...RUNNING, OLD: BAD });
    // the edit back is one that no reload has read
    expect(await h.apply(ADD_C)).toEqual(refusedWith('conflict'));

    await h.applied(ADD_C);

    expect(config().drivers['OLD']).toMatchObject({ state: 'left-out', entry: BAD });
    expect(config().issues).toContainEqual(issueOf('OLD'));
  });

  it('[03 §8] with a static file that fails step 3 the edit gets a revision and copy', async () => {
    const daemon = await started();
    await h.writeStatic({}, { main: BROKEN_MAIN });
    await handEdit({ A: EDITED_A, BAD });

    expect((await daemon.reload()).ok).toBe(false);

    expect(config().revision).toBe(2);
    expect(await h.files.readDynamic()).toMatchObject({ revision: 2 });
    expect(await h.files.revisionNames()).toEqual([revisionName(1), revisionName(2)]);
    expect(await h.files.readRevision(2)).toMatchObject({ drivers: { A: EDITED_A } });
  });
});

describe('apply after the dynamic file stopped parsing', () => {
  async function broken(daemon: Daemon): Promise<void> {
    await writeFile(h.files.dynamic, BROKEN_YAML);
    expect((await daemon.reload()).ok).toBe(false);
  }

  it('[03 §8] an apply of another entry writes the others with the content read before', async () => {
    // the dynamic `S` is left out, so the reading shows only the static one
    await h.writeStatic({ drivers: { S: ok('static') } });
    const drivers = { ...RUNNING, S: ok('dynamic') };
    await h.writeDynamic({ revision: 1, drivers });
    await broken(await h.start());

    await h.applied(ADD_C);

    expect(await fileDrivers()).toEqual({ ...drivers, C: ok('c') });
  });

  it('[03 §8] a value the reading shows as `hidden` is written as its real value', async () => {
    const entry = { type: 'acme.none', host: 'plain-h0st' };
    await h.writeStatic();
    await h.writeDynamic(
      { revision: 1, drivers: { U: entry } },
      { revision: 1, drivers: { U: { ...entry, host: HIDDEN } } },
    );
    await broken(await h.start());
    expect(config().drivers['U']?.entry).toEqual({ ...entry, host: HIDDEN });

    await h.applied(ADD_C);

    expect(await fileDrivers()).toEqual({ U: entry, C: ok('c') });
  });

  it('[03 §3.1] after a start with such a file, the candidate alone is written', async () => {
    await h.writeStatic();
    await h.files.writeRevision(4, { revision: 4, drivers: RUNNING });
    await writeFile(h.files.dynamic, BROKEN_YAML);
    await h.start();

    expect(await h.applied(ADD_C)).toMatchObject({ revision: 5 });

    expect(await fileDrivers()).toEqual({ C: ok('c') });
  });
});

describe('a hand edit no reload has read', () => {
  const EDIT: Entries = { A: EDITED_A, B: ok('b'), HAND: ok('hand') };

  async function edited(drivers: Entries = EDIT): Promise<void> {
    await started();
    await handEdit(drivers);
  }

  it('[03 §8] the apply is `conflict` and no runner is called', async () => {
    await edited();
    const calls = h.runners.calls.length;

    expect(await h.apply(ADD_C)).toEqual(refusedWith('conflict'));

    expect(h.runners.calls).toHaveLength(calls);
  });

  it('[03 §8] the edit has its own revision and copy', async () => {
    await edited();

    await h.apply(ADD_C);

    expect(await h.files.readDynamic()).toMatchObject({ revision: 2, drivers: EDIT });
    expect(await h.files.revisionNames()).toEqual([revisionName(1), revisionName(2)]);
    expect(await h.files.readRevision(2)).toMatchObject({ revision: 2, drivers: EDIT });
  });

  it('[03 §8] the reading shows it when the answer arrives; `onChange` fired', async () => {
    await edited();
    const seen: ControlSnapshot['config'][] = [];
    h.control.onChange((snapshot) => seen.push(snapshot.config));

    const atAnswer = await h.apply(ADD_C).then(config);

    expect(atAnswer.revision).toBe(2);
    expect(atAnswer.drivers['A']).toMatchObject({ state: 'active', entry: EDITED_A });
    expect(atAnswer.drivers['HAND']).toMatchObject({ state: 'left-out', entry: ok('hand') });
    expect(seen.at(-1)).toEqual(atAnswer);
  });

  it('[03 §8] the next apply on that revision is applied; the edit is in its `plan`', async () => {
    await edited();
    await h.apply(ADD_C);

    const result = await h.applied(ADD_C);

    expect(result.revision).toBe(3);
    expect(result.plan).toEqual({
      'drivers.A': 'change',
      'drivers.C': 'start',
      'drivers.HAND': 'start',
    });
  });

  it('[03 §5.1] a plain `sensitive` value moves to the secrets file', async () => {
    await edited({ ...RUNNING, S: secretEntry({ password: 'typed-pa55' }) });

    expect(await h.apply(ADD_C)).toEqual(refusedWith('conflict'));

    const name = refIn(at(await h.files.readDynamic(), 'drivers', 'S', 'password'));
    expect((await h.files.readSecrets())[name]).toEqual({
      owner: 'drivers.S',
      value: 'typed-pa55',
    });
    const holding = Object.entries(await h.configFiles())
      .filter(([, text]) => text.includes('typed-pa55'))
      .map(([file]) => file);
    expect(holding).toEqual(['config.secrets.yaml']);
    expect(config().drivers['S']?.entry['password']).toEqual({ $secret: name });
    expect(JSON.stringify(h.control.snapshot())).not.toContain('typed-pa55');
  });

  it('[03 §2.4] an added invalid entry: the next apply is `invalid` until it is removed', async () => {
    await edited({ ...RUNNING, BAD });
    expect(await h.apply(ADD_C)).toEqual(refusedWith('conflict'));

    expect(await h.refused(ADD_C)).toContainEqual(issueOf('BAD'));

    await h.applied({ drivers: { ...ADD_C.drivers, remove: ['BAD'] } });
  });

  it('[03 §8] an edit that does not parse: `conflict`, `revision` 0, then replaced', async () => {
    await started();
    await writeFile(h.files.dynamic, BROKEN_YAML);

    expect(await h.apply(ADD_C)).toEqual(refusedWith('conflict'));
    expect(config().revision).toBe(0);

    expect(await h.applied(ADD_C)).toMatchObject({ revision: 2 });
    expect(await fileDrivers()).toEqual({ ...RUNNING, C: ok('c') });
  });

  it('[03 §5.1] a file that did not parse and still does not is no new edit', async () => {
    const daemon = await started();
    await writeFile(h.files.dynamic, BROKEN_YAML);
    expect((await daemon.reload()).ok).toBe(false);
    await writeFile(h.files.dynamic, 'apis: [\n');

    await appliedAs(await h.apply(ADD_C));
  });

  it('[02 §7] a deleted file reads as empty: `conflict`', async () => {
    await started();
    await rm(h.files.dynamic);

    expect(await h.apply(ADD_C)).toEqual(refusedWith('conflict'));

    expect(config().revision).toBe(2);
    expect(config().drivers).toEqual({});
  });

  it('[03 §8] a change of comments only is no edit', async () => {
    await started();
    const content = JSON.stringify({ revision: 1, drivers: RUNNING });
    await writeFile(h.files.dynamic, `# a note\n${content}\n`);

    await appliedAs(await h.apply(ADD_C));
  });
});
