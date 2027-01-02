// What the job `rig` leaves for the job `report`: test-rig/03 §3 and §6. The rig, SSH and the vitest
// run are the fake bench.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

import type { DutName } from '@kapsle/rig';

import { FakeRigBench } from './fake-rig-bench.ts';
import { runRigJob, type RigJobDeps } from './rig-job.ts';
import {
  RESULTS_FILE,
  type DutResult,
  type FileAttempt,
  type Reading,
  type RigResults,
} from './rig-results.ts';

const TMP = mkdtempSync(path.join(tmpdir(), 'rig-results-'));
after(() => {
  rmSync(TMP, { recursive: true, force: true });
});

const RIG01 = 'rig01-install.test.ts';
const RIG02 = 'rig02-di.test.ts';
const SHA = '0123456789abcdef0123456789abcdef01234567';

const sha256 = (text: string): string => createHash('sha256').update(text).digest('hex');
const SUMS = `${sha256('Debian package')}  kapsle_0.1.0_all.deb\n`;

/** An unpacked archive with two test files, which both DUTs have. */
function newRoot(onMain: boolean): string {
  const root = mkdtempSync(path.join(TMP, 'root-'));
  const files: Readonly<Record<string, string>> = {
    'commit.json': JSON.stringify({ sha: SHA, onMain }),
    'release/kapsle_0.1.0_all.deb': 'Debian package',
    'release/SHA256SUMS': SUMS,
    [`tests/e2e/rig/${RIG01}`]: '',
    [`tests/e2e/rig/${RIG02}`]: '',
  };
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    writeFileSync(path.join(root, name), content);
  }
  return root;
}

interface Run {
  readonly suite?: string;
  readonly dut?: string;
  readonly onMain?: boolean;
  readonly deps?: RigJobDeps;
}

interface Archive {
  readonly dir: string;
  /** As the job `report` reads it: from the file. */
  readonly results: RigResults;
}

async function archiveOf(bench: FakeRigBench, run: Run = {}): Promise<Archive> {
  const { suite = 'full', dut = '', onMain = true, deps = bench.deps } = run;
  // the directory and its parent are missing
  const dir = path.join(mkdtempSync(path.join(TMP, 'out-')), 'for', 'report');

  const done = await runRigJob({ root: newRoot(onMain), outDir: dir, suite, dut }, deps);

  assert.ok(done.ok, done.ok ? '' : `${done.kind}: ${done.message}`);
  const json: unknown = JSON.parse(readFileSync(path.join(dir, RESULTS_FILE), 'utf8'));
  assert.deepEqual(json, done.results);
  return { dir, results: done.results };
}

function dutOf({ results }: Archive, dut: DutName): DutResult {
  const found = results.runs.find((run) => run.dut === dut);
  assert.ok(found, `no result of ${dut}`);
  return found;
}

function valueOf<T>(reading: Reading<T>): T {
  assert.ok(reading.ok, reading.ok ? '' : reading.reason);
  return reading.value;
}

function assertUnread(reading: Reading<unknown>): void {
  assert.ok(!reading.ok, 'there is a value');
  assert.notEqual(reading.reason, '');
}

const journalOf = (archive: Archive, dut: DutName): string =>
  readFileSync(path.join(archive.dir, valueOf(dutOf(archive, dut).journal)), 'utf8');

function assertHas(values: readonly string[], expected: readonly string[]): void {
  for (const one of expected) assert.ok(values.includes(one), `${one} is not in ${values.join()}`);
}

describe('results.json', () => {
  test('[test-rig/03 §3] it says the commit, the checksum of the files, the suite, the DUTs and the result', async () => {
    const { results } = await archiveOf(new FakeRigBench());

    assert.deepEqual(results.commit, { sha: SHA, onMain: true });
    assert.equal(results.checksum, sha256(SUMS));
    assert.equal(results.suite, 'full');
    assert.deepEqual(results.duts, ['MC.02', 'MC.03']);
    assert.equal(results.result, 'green');
    assert.deepEqual(results.problems, []);
  });

  test('[test-rig/03 §3] a part of the suite, one DUT and a branch can be told from a full run', async () => {
    const run = { suite: 'rig02', dut: 'MC.03', onMain: false };

    const { results } = await archiveOf(new FakeRigBench(), run);

    assert.deepEqual(results.commit, { sha: SHA, onMain: false });
    assert.equal(results.suite, 'rig02');
    assert.deepEqual(results.duts, ['MC.03']);
    assert.deepEqual(
      results.runs.map(({ dut }) => dut),
      ['MC.03'],
    );
  });

  test('[test-rig/03 §3] it has both attempts of a red file, with the failed tests and their message', async () => {
    const bench = new FakeRigBench();
    const red = (message: string): FileAttempt => ({
      green: false,
      failedTests: [{ title: 'Digital inputs > [14 §10] a rising edge', message }],
    });
    bench.setAttempts('MC.02', RIG02, red('got false'), red('no event'));
    bench.setAttempts('MC.03', RIG02, red('got false'), { green: true });

    const archive = await archiveOf(bench);

    assert.equal(archive.results.result, 'red');
    assert.deepEqual(dutOf(archive, 'MC.02').files, [
      { file: RIG01, result: 'green', attempts: [{ green: true }] },
      { file: RIG02, result: 'always', attempts: [red('got false'), red('no event')] },
    ]);
    assert.deepEqual(dutOf(archive, 'MC.03').files, [
      { file: RIG01, result: 'green', attempts: [{ green: true }] },
      { file: RIG02, result: 'sometimes', attempts: [red('got false'), { green: true }] },
    ]);
  });

  test('[test-rig/03 §3] the self-check is in it after a green run', async () => {
    const { results } = await archiveOf(new FakeRigBench());

    assert.deepEqual(results.selfCheck, { ok: true });
  });

  test('[test-rig/03 §3] it is written after a broken rig, with the failures of the self-check', async () => {
    const bench = new FakeRigBench();
    const text = 'IE.05 does not answer';
    bench.selfCheck = { ok: false, failures: [{ kind: 'host', part: 'IE.05', text }] };

    const { results } = await archiveOf(bench);

    assert.equal(results.result, 'rig broken');
    assert.deepEqual(results.selfCheck, bench.selfCheck);
    assert.deepEqual(results.runs, []);
  });
});

describe('what is read from a DUT', () => {
  /** Each DUT writes one line to its journal while rig02 runs, whatever the result. */
  function withLines(bench: FakeRigBench): RigJobDeps {
    const { tests } = bench.deps;
    return {
      ...bench.deps,
      tests: {
        run: (dut, file, deadlineMs) => {
          if (file === RIG02) bench.duts[dut].journal.push(`rig02 on ${dut}`);
          return tests.run(dut, file, deadlineMs);
        },
      },
    };
  }

  test('[test-rig/03 §3] the journal, the config check and the versions of each DUT, after its tests', async () => {
    const bench = new FakeRigBench();

    // the bench answers only for the DUT in use, so MC.02 is read before MC.03 is used
    const archive = await archiveOf(bench, { deps: withLines(bench) });

    for (const dut of ['MC.02', 'MC.03'] as const) {
      const other = dut === 'MC.02' ? 'MC.03' : 'MC.02';
      const journal = journalOf(archive, dut);
      assert.match(journal, /Started kapsle\.service/);
      assert.ok(journal.includes(`rig02 on ${dut}`), journal);
      assert.ok(!journal.includes(`rig02 on ${other}`), journal);

      const { configCheck, versions } = dutOf(archive, dut);
      assert.equal(valueOf(configCheck).code, 0);
      assert.equal(valueOf(versions.kapsle), '0.1.0');
      assert.equal(valueOf(versions.kapsleUnipi), '0.1.0');
      assert.equal(valueOf(versions.node), 'v24.0.0');
      assert.equal(valueOf(versions.debian), '13.1');
    }
  });

  test('[test-rig/03 §3] the journal has no line of an earlier run', async () => {
    const bench = new FakeRigBench();
    bench.duts['MC.02'].journal.push('a line of the run before');

    const journal = journalOf(await archiveOf(bench, { dut: 'MC.02' }), 'MC.02');

    assert.match(journal, /Started kapsle\.service/);
    assert.ok(!journal.includes('a line of the run before'), journal);
  });

  test('[test-rig/03 §3] the issues `kapsle config check` finds are a value, not a failure to read', async () => {
    const bench = new FakeRigBench();
    bench.duts['MC.02'].configIssues.push('drivers.ext2: unknown type');

    const archive = await archiveOf(bench, { dut: 'MC.02' });

    const { code, output } = valueOf(dutOf(archive, 'MC.02').configCheck);
    assert.equal(code, 1);
    assert.match(output, /drivers\.ext2: unknown type/);
  });

  test('[test-rig/03 §3] after a red run everything is read too', async () => {
    const bench = new FakeRigBench();
    const red: FileAttempt = { green: false, failedTests: [], problem: 'a hook failed' };
    bench.setAttempts('MC.02', RIG02, red, red);

    const archive = await archiveOf(bench, { deps: withLines(bench) });

    assert.equal(archive.results.result, 'red');
    assert.match(journalOf(archive, 'MC.02'), /rig02 on MC\.02/);
    assert.equal(valueOf(dutOf(archive, 'MC.02').configCheck).code, 0);
    assert.equal(valueOf(dutOf(archive, 'MC.02').versions.kapsle), '0.1.0');
  });

  test('[test-rig/03 §3] when kapsle is not installed, the archive says so and holds the rest', async () => {
    const bench = new FakeRigBench();
    const red: FileAttempt = { green: false, failedTests: [], problem: 'apt-get failed' };
    bench.setAttempts('MC.02', RIG01, red, red);

    const archive = await archiveOf(bench, { dut: 'MC.02' });

    const { configCheck, versions, journal } = dutOf(archive, 'MC.02');
    assertUnread(configCheck);
    assertUnread(versions.kapsle);
    assertUnread(versions.kapsleUnipi);
    assert.equal(valueOf(versions.node), 'v24.0.0');
    assert.equal(valueOf(versions.debian), '13.1');
    valueOf(journal);
  });

  test('[test-rig/03 §3] when a DUT is silent, the archive says so and holds the other one', async () => {
    const bench = new FakeRigBench();
    bench.duts['MC.02'].silent = true;

    const archive = await archiveOf(bench);

    assert.equal(archive.results.result, 'red');
    const { problem, configCheck, versions, journal } = dutOf(archive, 'MC.02');
    assert.match(problem ?? '', /does not answer/);
    for (const reading of [configCheck, journal, ...Object.values(versions)]) {
      assertUnread(reading);
    }
    assert.match(journalOf(archive, 'MC.03'), /Started kapsle\.service/);
    assert.equal(valueOf(dutOf(archive, 'MC.03').versions.kapsle), '0.1.0');
  });
});

describe('what `report` has to hide', () => {
  test('[test-rig/03 §6] the addresses, host names and serial numbers of the host and of each DUT', async () => {
    const bench = new FakeRigBench();
    bench.duts['MC.03'].ipAddresses = ['192.0.2.3', '2001:db8::3'];

    const { hide } = (await archiveOf(bench)).results;

    assertHas(hide.addresses, [
      ...['192.0.2.1', '02:00:00:00:00:01'],
      ...['192.0.2.2', '02:00:00:00:00:02'],
      ...['192.0.2.3', '2001:db8::3', '02:00:00:00:00:03'],
    ]);
    assertHas(hide.hostNames, ['fake-rig-host', 'dut-2', 'dut-3']);
    assertHas(hide.serialNumbers, ['1000000001', '1000000002', '1000000003']);
    assert.deepEqual(hide.unread, []);
  });

  test('[test-rig/03 §6] what could not be read is named, for the host and for a DUT', async () => {
    const bench = new FakeRigBench();
    bench.host = { ...bench.host, serialNumbers: [], unread: ['serial number of the host'] };
    bench.duts['MC.02'].serialNumber = undefined;

    const { hide } = (await archiveOf(bench)).results;

    assertHas(hide.unread, ['serial number of the host']);
    const ofDut = hide.unread.filter((line) => line.includes('MC.02'));
    assert.equal(ofDut.length, 1, hide.unread.join());
    assert.match(ofDut[0] ?? '', /serial number/);
    assertHas(hide.serialNumbers, ['1000000003']);
  });

  test('[test-rig/03 §6] a silent DUT has its address of rig.yaml there, and the rest named', async () => {
    const bench = new FakeRigBench();
    bench.duts['MC.02'].silent = true;

    const { hide } = (await archiveOf(bench)).results;

    assertHas(hide.addresses, ['192.0.2.2']);
    const unread = hide.unread.filter((line) => line.includes('MC.02')).join('\n');
    for (const what of [/address/, /host name/, /serial number/]) assert.match(unread, what);
  });

  test('[test-rig/03 §6] after a broken rig the addresses of the host and of rig.yaml are there', async () => {
    const bench = new FakeRigBench();
    const text = 'MC.02: no SSH login at root@192.0.2.2';
    bench.selfCheck = { ok: false, failures: [{ kind: 'dut', dut: 'MC.02', text }] };

    const { hide } = (await archiveOf(bench)).results;

    assertHas(hide.addresses, ['192.0.2.1', '192.0.2.2', '192.0.2.3']);
    assertHas(hide.hostNames, ['fake-rig-host']);
  });
});
