// What a rig run leads to: the table of test-rig/03 §4, and the commit status of basics/08 §3. GitHub
// is the fake repository; the archive of the job `rig` is a temp folder.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

import type { DutName } from '@kapsle/rig';

import { FakeReportGitHub, type FakeIssue, type ReportGitHubCall } from './fake-report-github.ts';
import { planReport, runReport, type ReportResult } from './rig-report.ts';
import { RESULTS_FILE, type DutResult, type FileResult, type RigResults } from './rig-results.ts';

const TMP = mkdtempSync(path.join(tmpdir(), 'rig-report-'));
after(() => {
  rmSync(TMP, { recursive: true, force: true });
});
const newDir = (): string => mkdtempSync(path.join(TMP, 'd-'));

const OLDER = 'a'.repeat(40);
const SHA = '0123456789abcdef0123456789abcdef01234567';
const CHECKSUM = '9f2c'.repeat(16);
const BOTH: readonly DutName[] = ['MC.02', 'MC.03'];

const RED_FILE: FileResult = {
  file: 'rig02-di.test.ts',
  result: 'always',
  attempts: [
    { green: false, failedTests: [{ title: 'a case', message: 'got false' }] },
    { green: false, failedTests: [{ title: 'a case', message: 'got false' }] },
  ],
};
const GREEN_FILE: FileResult = {
  file: 'rig02-di.test.ts',
  result: 'green',
  attempts: [{ green: true }],
};

interface Run {
  readonly suite?: string;
  readonly duts?: readonly DutName[];
  readonly onMain?: boolean;
  readonly result: RigResults['result'];
}

function resultsOf({ suite = 'full', duts = BOTH, onMain = true, result }: Run): RigResults {
  const value = { ok: true, value: '0.1.0' } as const;
  const runs = duts.map((dut): DutResult => ({
    dut,
    files: [result === 'red' ? RED_FILE : GREEN_FILE],
    notRun: [],
    journal: { ok: true, value: `${dut}/journal.log` },
    configCheck: { ok: true, value: { code: 0, output: '' } },
    versions: { kapsle: value, kapsleUnipi: value, node: value, debian: value },
  }));
  const broken = result === 'rig broken';
  return {
    commit: { sha: SHA, onMain },
    checksum: CHECKSUM,
    suite,
    duts,
    result,
    problems: broken ? ['self-check: no answer'] : [],
    selfCheck: broken ? null : { ok: true },
    runs: broken ? [] : runs,
    hide: { addresses: [], hostNames: [], serialNumbers: [], unread: [] },
  };
}

function archiveOf(run: Run): string {
  const dir = newDir();
  const results = resultsOf(run);
  for (const { dut } of results.runs) {
    mkdirSync(path.join(dir, dut));
    writeFileSync(path.join(dir, dut, 'journal.log'), `a line of ${dut}\n`);
  }
  writeFileSync(path.join(dir, RESULTS_FILE), JSON.stringify(results));
  return dir;
}

interface World {
  readonly github: FakeReportGitHub;
  /** Closed, with `needs-rig`; the tested commit contains it. */
  readonly task: FakeIssue;
}

function newWorld(): World {
  const github = new FakeReportGitHub();
  github.addCommits(OLDER, SHA);
  github.addStatus(OLDER, 'success');
  const task = github.addIssue(312, { open: false, labels: ['needs-rig'] });
  github.addMergedPull({ number: 400, body: 'Closes #312', mergeCommit: OLDER });
  return { github, task };
}

const report = (dir: string, github: FakeReportGitHub): Promise<ReportResult> =>
  runReport({ dir, analysisFile: undefined }, github);

const opsOf = (github: FakeReportGitHub): ReportGitHubCall['op'][] =>
  github.writes.map(({ op }) => op);

/** The table, without the two rows that set a status. */
const NO_STATUS = [
  ['a part of the suite', { suite: 'rig01,rig02' }],
  ['one DUT', { duts: ['MC.02'] }],
  ['soak', { suite: 'soak', duts: ['MC.02'] }],
] as const;

describe('a full run of both DUTs on main', () => {
  test('[test-rig/03 §4] green: the status is success, needs-rig is removed, no Bug', async () => {
    const { github, task } = newWorld();

    assert.deepEqual(await report(archiveOf({ result: 'green' }), github), { ok: true });

    assert.equal(github.statusOf(SHA)?.state, 'success');
    assert.ok(!task.labels.has('needs-rig'));
    assert.deepEqual(task.comments, [`Verified on the rig, ${SHA}`]);
    assert.deepEqual(opsOf(github).sort(), ['comment', 'removeLabel', 'setStatus']);
  });

  test('[test-rig/03 §4] red: the status is failure, needs-rig stays, a Bug is opened', async () => {
    const { github, task } = newWorld();

    assert.deepEqual(await report(archiveOf({ result: 'red' }), github), { ok: true });

    assert.equal(github.statusOf(SHA)?.state, 'failure');
    assert.ok(task.labels.has('needs-rig'));
    assert.deepEqual(opsOf(github).sort(), ['createBug', 'setStatus']);
  });
});

describe('any other run', () => {
  for (const [what, run] of NO_STATUS) {
    test(`[test-rig/03 §4] ${what}, red on main: a Bug, no status, needs-rig stays`, async () => {
      const { github, task } = newWorld();

      assert.deepEqual(await report(archiveOf({ ...run, result: 'red' }), github), { ok: true });

      assert.deepEqual(opsOf(github), ['createBug']);
      assert.ok(task.labels.has('needs-rig'));
    });

    test(`[test-rig/03 §4] ${what}, green on main: nothing is written`, async () => {
      const { github } = newWorld();

      assert.deepEqual(await report(archiveOf({ ...run, result: 'green' }), github), { ok: true });

      assert.deepEqual(github.writes, []);
    });
  }

  for (const result of ['green', 'red'] as const) {
    test(`[test-rig/03 §4] another branch, a full run of both DUTs, ${result}: nothing is written`, async () => {
      const { github } = newWorld();

      const done = await report(archiveOf({ onMain: false, result }), github);

      assert.deepEqual(done, { ok: true });
      assert.deepEqual(github.writes, []);
    });
  }

  test('[test-rig/03 §4] rig broken, a full run on main: nothing is written', async () => {
    const { github } = newWorld();

    assert.deepEqual(await report(archiveOf({ result: 'rig broken' }), github), { ok: true });

    assert.deepEqual(github.writes, []);
  });
});

describe('a results.json that cannot be used', () => {
  const good = resultsOf({ result: 'red' });
  const [first, ...others] = good.runs;
  assert.ok(first);
  const elsewhere = { ...first, journal: { ok: true, value: '../secret.log' } };
  const CASES: readonly (readonly [string, string | undefined])[] = [
    ['missing', undefined],
    ['empty', ''],
    ['no JSON', '{"commit":'],
    ['of another form', JSON.stringify({ ...good, commit: 'main' })],
    ['with an unknown result', JSON.stringify({ ...good, result: 'yellow' })],
    [
      'with a journal outside the archive',
      JSON.stringify({ ...good, runs: [elsewhere, ...others] }),
    ],
  ];

  for (const [what, text] of CASES) {
    test(`[test-rig/03 §4] ${what}: nothing is written, and the job fails`, async () => {
      const { github } = newWorld();
      const dir = newDir();
      if (text !== undefined) writeFileSync(path.join(dir, RESULTS_FILE), text);

      const done = await report(dir, github);

      assert.ok(!done.ok, 'the job is green');
      assert.notDeepEqual(done.problems, []);
      assert.deepEqual(github.writes, []);
      assert.equal((await planReport(dir, github)).ok, false);
    });
  }
});

describe('the commit status', () => {
  test('[basics/08 §3] its context is rig and its text has the whole checksum of the files', async () => {
    const { github } = newWorld();

    await report(archiveOf({ result: 'green' }), github);

    assert.deepEqual(
      github.writes.filter(({ op }) => op === 'setStatus'),
      [
        {
          op: 'setStatus',
          sha: SHA,
          status: {
            context: 'rig',
            state: 'success',
            description: `full run green · files ${CHECKSUM}`,
          },
        },
      ],
    );
    assert.ok((github.statusOf(SHA)?.description.length ?? 0) <= 140);
  });

  test('[basics/08 §3] the text of a red run does not say green', async () => {
    const { github } = newWorld();

    await report(archiveOf({ result: 'red' }), github);

    const description = github.statusOf(SHA)?.description ?? '';
    assert.equal(description, `full run red · files ${CHECKSUM}`);
    assert.doesNotMatch(description, /green/);
  });
});

describe('a call to GitHub that fails', () => {
  async function failing(
    github: FakeReportGitHub,
    op: ReportGitHubCall['op'],
    result: 'green' | 'red',
  ): Promise<void> {
    github.fail((call) => call.op === op);
    const done = await report(archiveOf({ result }), github);
    assert.ok(!done.ok, 'the job is green');
    assert.equal(done.problems.length, 1, done.problems.join('\n'));
  }

  test('[test-rig/03 §4] the status, after a green run: needs-rig is still removed', async () => {
    const { github, task } = newWorld();
    await failing(github, 'setStatus', 'green');
    assert.ok(!task.labels.has('needs-rig'));
  });

  test('[test-rig/03 §4] the status, after a red run: the Bug is still opened', async () => {
    const { github } = newWorld();
    await failing(github, 'setStatus', 'red');
    assert.ok([...github.issues.values()].some(({ type }) => type === 'Bug'));
  });

  test('[test-rig/03 §4] the list of Tasks: the status is still set', async () => {
    const { github } = newWorld();
    await failing(github, 'issuesWith', 'green');
    assert.equal(github.statusOf(SHA)?.state, 'success');
  });

  test('[test-rig/03 §4] the Bug: the status is still set', async () => {
    const { github } = newWorld();
    await failing(github, 'createBug', 'red');
    assert.equal(github.statusOf(SHA)?.state, 'failure');
  });
});

describe('the plan, before the Analyst', () => {
  test('[test-rig/03 §6] a Bug is due: it has the commit and the last green one, and writes nothing', async () => {
    const { github } = newWorld();

    const plan = await planReport(archiveOf({ result: 'red', suite: 'rig02' }), github);

    assert.deepEqual(plan, {
      ok: true,
      bug: true,
      sha: SHA,
      lastGreen: { kind: 'commit', sha: OLDER },
    });
    assert.deepEqual(github.writes, []);
  });

  for (const [what, run] of [
    ['a green run', { result: 'green' }],
    ['a red run of another branch', { result: 'red', onMain: false }],
    ['a broken rig', { result: 'rig broken' }],
  ] as const) {
    test(`[test-rig/03 §4] ${what}: no Bug is due`, async () => {
      const { github } = newWorld();

      assert.deepEqual(await planReport(archiveOf(run), github), { ok: true, bug: false });

      assert.deepEqual(github.writes, []);
    });
  }
});
