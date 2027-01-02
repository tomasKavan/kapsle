// The order of the job `rig`: test-rig/03 §3, test-rig/02 §3 and §4. The rig, SSH and the vitest run
// are the fake bench, which has one log for all three. What the job writes: rig-results.test.ts.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { after, describe, test } from 'node:test';

import type { DutName } from '@kapsle/rig';

import { PURGE_COMMAND, REMOVE_FILES_COMMAND } from './dut-commands.ts';
import { FakeRigBench, type RigBenchCall } from './fake-rig-bench.ts';
import { runRigJob, type RigJobDeps, type RigJobRefusal, type RigJobResult } from './rig-job.ts';
import type { DutResult, FileAttempt, FileResult, RigResults } from './rig-results.ts';

const TMP = mkdtempSync(path.join(tmpdir(), 'rig-job-'));
after(() => {
  rmSync(TMP, { recursive: true, force: true });
});

const RIG01 = 'rig01-install.test.ts';
const RIG02 = 'rig02-di.test.ts';
const RIG05 = 'rig05-extensions.test.ts';
const SOAK = 'soak.test.ts';
const DEB = 'kapsle_0.1.0_all.deb';

const HOUR_MS = 60 * 60_000;

const RED: FileAttempt = {
  green: false,
  failedTests: [{ title: '[14 §10] a case', message: 'expected true, got false' }],
};
const GREEN: FileAttempt = { green: true };

/** An unpacked archive with four test files. MC.03 has rig01 and rig02 of them. */
function newRoot(): string {
  const root = mkdtempSync(path.join(TMP, 'root-'));
  const text = 'Debian package';
  const files: Readonly<Record<string, string>> = {
    'commit.json': JSON.stringify({ sha: 'a'.repeat(40), onMain: true }),
    [`release/${DEB}`]: text,
    'release/SHA256SUMS': `${createHash('sha256').update(text).digest('hex')}  ${DEB}\n`,
    ...Object.fromEntries([RIG01, RIG02, RIG05, SOAK].map((f) => [`tests/e2e/rig/${f}`, ''])),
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
  readonly root?: string;
  readonly outDir?: string;
  readonly deps?: RigJobDeps;
}

const newOut = (): string => path.join(mkdtempSync(path.join(TMP, 'out-')), 'results');

function start(bench: FakeRigBench, run: Run = {}): Promise<RigJobResult> {
  const { suite = 'full', dut = '', root = newRoot(), outDir = newOut(), deps = bench.deps } = run;
  return runRigJob({ root, outDir, suite, dut }, deps);
}

async function resultsOf(bench: FakeRigBench, run: Run = {}): Promise<RigResults> {
  const done = await start(bench, run);
  assert.ok(done.ok, done.ok ? '' : `${done.kind}: ${done.message}`);
  return done.results;
}

const isCleaning = (command: string): boolean => /^(apt-get|rm) /.test(command);

/** The log as short lines, without the commands that only read. */
function stepsOf({ calls }: FakeRigBench): string[] {
  const line = (call: RigBenchCall): string[] => {
    switch (call.op) {
      case 'openRig':
        return []; // it moves nothing
      case 'reset':
      case 'selfCheck':
        return [call.op];
      case 'use':
        return [`use ${call.dut}`];
      case 'tests':
        return [`${call.dut} ${call.file}`];
      case 'ssh':
        return isCleaning(call.command) ? [`${call.dut} ${call.command}`] : [];
    }
  };
  return calls.flatMap(line);
}

const filesRunOn = (bench: FakeRigBench, dut: DutName): string[] =>
  bench.calls.flatMap((call) => (call.op === 'tests' && call.dut === dut ? [call.file] : []));

const resetsOf = (bench: FakeRigBench): number =>
  bench.calls.filter(({ op }) => op === 'reset').length;

function dutOf(results: RigResults, dut: DutName): DutResult {
  const found = results.runs.find((run) => run.dut === dut);
  assert.ok(found, `no result of ${dut}`);
  return found;
}

function fileOf(results: RigResults, dut: DutName, file: string): FileResult {
  const found = dutOf(results, dut).files.find((one) => one.file === file);
  assert.ok(found, `no result of ${file} on ${dut}`);
  return found;
}

/** Nothing was tested, and the rig was left reset. */
function assertBroken(bench: FakeRigBench, results: RigResults): void {
  assert.equal(results.result, 'rig broken');
  const steps = stepsOf(bench);
  assert.deepEqual(
    steps.filter((step) => step !== 'reset' && step !== 'selfCheck'),
    [],
  );
  assert.equal(steps.at(-1), 'reset');
  assert.equal(resetsOf(bench), 2);
}

describe('a green run', () => {
  test('[test-rig/03 §3] reset, self-check, for each DUT use, clean and tests, then reset', async () => {
    const bench = new FakeRigBench();
    for (const dut of Object.values(bench.duts)) {
      dut.packages.set('kapsle', '0.0.9').set('kapsle-unipi', '0.0.9');
    }

    const results = await resultsOf(bench);

    assert.equal(results.result, 'green');
    assert.deepEqual(stepsOf(bench), [
      'reset',
      'selfCheck',
      'use MC.02',
      `MC.02 ${PURGE_COMMAND}`,
      `MC.02 ${REMOVE_FILES_COMMAND}`,
      `MC.02 ${RIG01}`,
      `MC.02 ${RIG02}`,
      `MC.02 ${RIG05}`,
      'use MC.03',
      `MC.03 ${PURGE_COMMAND}`,
      `MC.03 ${REMOVE_FILES_COMMAND}`,
      `MC.03 ${RIG01}`,
      `MC.03 ${RIG02}`,
      'reset',
    ]);
  });
});

describe('a refused run', () => {
  async function assertRefused(
    run: Run,
    kind: RigJobRefusal,
    bench: FakeRigBench,
  ): Promise<string> {
    const outDir = newOut();

    const done = await start(bench, { ...run, outDir });

    assert.ok(!done.ok, 'the run was accepted');
    assert.equal(done.kind, kind);
    assert.deepEqual(
      bench.calls.filter(({ op }) => op !== 'openRig'),
      [],
    );
    assert.equal(existsSync(outDir), false);
    return done.message;
  }

  test('[test-rig/03 §3] a refused suite or dut calls neither the rig, SSH nor vitest', async () => {
    const suite = await assertRefused({ suite: 'rig77' }, 'suite-refused', new FakeRigBench());
    assert.match(suite, /rig77/);

    const dut = await assertRefused({ dut: 'MC.04' }, 'suite-refused', new FakeRigBench());
    assert.match(dut, /MC\.04/);
  });

  test('[test-rig/03 §3] a broken rig.yaml fails with every problem, and nothing moves', async () => {
    const bench = new FakeRigBench();
    bench.rigFileProblems.push('cuts: MC.09 is no part', 'wires: MC.01.DI.01 is used twice');

    const message = await assertRefused({}, 'rig-file-refused', bench);

    for (const problem of bench.rigFileProblems) assert.ok(message.includes(problem), message);
  });

  test('[test-rig/03 §3] release files that do not match their checksums are refused', async () => {
    const root = newRoot();
    writeFileSync(path.join(root, 'release', DEB), 'changed');

    const message = await assertRefused({ root }, 'files-refused', new FakeRigBench());

    assert.ok(message.includes(DEB), message);
  });

  test('[test-rig/03 §3] an archive that does not say its commit is refused', async () => {
    const root = newRoot();
    rmSync(path.join(root, 'commit.json'));

    const message = await assertRefused({ root }, 'files-refused', new FakeRigBench());

    assert.match(message, /commit\.json/);
  });
});

describe('a broken rig', () => {
  test('[test-rig/02 §3] after a failed self-check no DUT is used, cleaned or tested', async () => {
    const bench = new FakeRigBench();
    const text = 'MC.02.RO.22 → MC.01.DI.02: stays 0';
    const failure = { kind: 'wire', from: 'MC.02.RO.22', to: 'MC.01.DI.02', text } as const;
    bench.selfCheck = { ok: false, failures: [failure] };

    const results = await resultsOf(bench);

    assertBroken(bench, results);
    assert.deepEqual(results.runs, []);
  });

  test('[test-rig/02 §3] a self-check that gives no result is a broken rig', async () => {
    const bench = new FakeRigBench();
    bench.selfCheck = new Error('the analog chip is gone');

    const results = await resultsOf(bench);

    assertBroken(bench, results);
    assert.equal(results.selfCheck, null);
    assert.match(results.problems.join('\n'), /the analog chip is gone/);
  });

  test('[test-rig/02 §3] when the first reset fails, no test runs', async () => {
    const bench = new FakeRigBench();
    bench.failReset(1, new Error('IE.05 does not answer'));

    const results = await resultsOf(bench);

    assertBroken(bench, results);
    assert.match(results.problems.join('\n'), /IE\.05 does not answer/);
  });

  test('[test-rig/03 §3] when only the last reset fails, the run is not green', async () => {
    const bench = new FakeRigBench();
    bench.failReset(2, new Error('IE.01 does not answer'));

    const results = await resultsOf(bench);

    assert.equal(results.result, 'rig broken');
    assert.match(results.problems.join('\n'), /IE\.01 does not answer/);
    assert.deepEqual(filesRunOn(bench, 'MC.03'), [RIG01, RIG02]);
  });
});

describe('the last reset', () => {
  async function assertLastReset(bench: FakeRigBench): Promise<RigResults> {
    const results = await resultsOf(bench);
    assert.equal(stepsOf(bench).at(-1), 'reset');
    assert.equal(resetsOf(bench), 2);
    assert.equal(results.result, 'red');
    return results;
  }

  test('[test-rig/03 §3] it runs after a red file', async () => {
    const bench = new FakeRigBench();
    bench.setAttempts('MC.03', RIG02, RED, RED);

    await assertLastReset(bench);
  });

  test('[test-rig/03 §3] it runs after a DUT that could not be used', async () => {
    const bench = new FakeRigBench();
    bench.failUse('MC.03', new Error('MC.03 does not start'));

    await assertLastReset(bench);
  });

  test('[test-rig/03 §3] it runs after an error of the vitest run, which the results name', async () => {
    const bench = new FakeRigBench();
    const error = new Error('spawn ENOENT');
    bench.setAttempts('MC.03', RIG02, error, error);

    const results = await assertLastReset(bench);

    assert.match(JSON.stringify(dutOf(results, 'MC.03')), /spawn ENOENT/);
  });

  test('[test-rig/03 §3] it runs before the job fails because it cannot write the results', async () => {
    const bench = new FakeRigBench();
    const file = path.join(mkdtempSync(path.join(TMP, 'out-')), 'a-file');
    writeFileSync(file, '');

    await assert.rejects(start(bench, { outDir: path.join(file, 'results') }), {
      message: /ENOTDIR|EEXIST/,
    });

    assert.equal(stepsOf(bench).at(-1), 'reset');
  });
});

describe('cleaning', () => {
  test('[test-rig/03 §3] the two commands of the design go to the DUT of the run only', async () => {
    const bench = new FakeRigBench();
    bench.duts['MC.02'].packages.set('kapsle', '0.0.9').set('kapsle-unipi', '0.0.9');

    await resultsOf(bench, { dut: 'MC.02' });

    const cleaning = bench.calls.flatMap((call) =>
      call.op === 'ssh' && isCleaning(call.command) ? [[call.dut, call.command]] : [],
    );
    assert.deepEqual(cleaning, [
      ['MC.02', 'apt-get purge -y kapsle kapsle-unipi'],
      ['MC.02', 'rm -rf /etc/kapsle /var/lib/kapsle /usr/lib/kapsle'],
    ]);
  });

  test('[test-rig/03 §3] a DUT that has neither package is clean, and is tested', async () => {
    const bench = new FakeRigBench(); // apt ends with 100: it knows none of them

    const results = await resultsOf(bench, { dut: 'MC.02' });

    assert.equal(results.result, 'green');
    assert.ok(stepsOf(bench).includes(`MC.02 ${REMOVE_FILES_COMMAND}`));
  });

  test('[test-rig/03 §3] a DUT that has one of the packages is tested without it', async () => {
    const bench = new FakeRigBench();
    const { packages } = bench.duts['MC.02'];
    packages.set('kapsle', '0.0.9');
    const before: number[] = [];
    const { tests } = bench.deps;
    const deps: RigJobDeps = {
      ...bench.deps,
      tests: {
        run: (...args) => {
          before.push(packages.size);
          return tests.run(...args);
        },
      },
    };

    const results = await resultsOf(bench, { suite: 'rig01', dut: 'MC.02', deps });

    assert.equal(results.result, 'green');
    assert.deepEqual(before, [0]);
  });

  for (const command of [PURGE_COMMAND, REMOVE_FILES_COMMAND]) {
    const [program = ''] = command.split(' ');
    test(`[test-rig/03 §3] when ${program} fails, this DUT is not tested and the run is red`, async () => {
      const bench = new FakeRigBench();
      bench.duts['MC.02'].packages.set('kapsle', '0.0.9').set('kapsle-unipi', '0.0.9');
      bench.answer((dut, one) => dut === 'MC.02' && one.startsWith(`${program} `), {
        ok: false,
        kind: 'failed',
        code: 100,
        stdout: '',
        stderr: 'E: the disk is read-only\n',
      });

      const results = await resultsOf(bench);

      assert.equal(results.result, 'red');
      assert.deepEqual(filesRunOn(bench, 'MC.02'), []);
      assert.match(dutOf(results, 'MC.02').problem ?? '', /the disk is read-only/);
      assert.deepEqual(dutOf(results, 'MC.02').notRun, [RIG01, RIG02, RIG05]);
      assert.deepEqual(filesRunOn(bench, 'MC.03'), [RIG01, RIG02]);
    });
  }
});

describe('a failure on one DUT', () => {
  test('[test-rig/02 §4] without rig01 nothing else runs on this DUT; the other runs all its files', async () => {
    const bench = new FakeRigBench();
    bench.setAttempts('MC.02', RIG01, RED, RED);

    const results = await resultsOf(bench);

    assert.equal(results.result, 'red');
    assert.deepEqual(filesRunOn(bench, 'MC.02'), [RIG01, RIG01]);
    assert.deepEqual(dutOf(results, 'MC.02').notRun, [RIG02, RIG05]);
    assert.deepEqual(filesRunOn(bench, 'MC.03'), [RIG01, RIG02]);
    assert.deepEqual(dutOf(results, 'MC.03').notRun, []);
  });

  test('[test-rig/02 §4] when the second try of rig01 is green, the other files run', async () => {
    const bench = new FakeRigBench();
    bench.setAttempts('MC.02', RIG01, RED, GREEN);

    const results = await resultsOf(bench);

    assert.equal(results.result, 'red');
    assert.equal(fileOf(results, 'MC.02', RIG01).result, 'sometimes');
    assert.deepEqual(filesRunOn(bench, 'MC.02'), [RIG01, RIG01, RIG02, RIG05]);
  });

  test('[test-rig/03 §3] a red file stops neither the later files nor the other DUT', async () => {
    const bench = new FakeRigBench();
    bench.setAttempts('MC.02', RIG02, RED, RED);

    const results = await resultsOf(bench);

    assert.equal(results.result, 'red');
    assert.deepEqual(filesRunOn(bench, 'MC.02'), [RIG01, RIG02, RIG02, RIG05]);
    assert.deepEqual(filesRunOn(bench, 'MC.03'), [RIG01, RIG02]);
  });

  test('[test-rig/03 §3] a DUT that does not answer is not tested, and the other is', async () => {
    const bench = new FakeRigBench();
    bench.failUse('MC.02', new Error('MC.02 does not answer over SSH'));

    const results = await resultsOf(bench);

    assert.equal(results.result, 'red');
    assert.deepEqual(filesRunOn(bench, 'MC.02'), []);
    assert.match(dutOf(results, 'MC.02').problem ?? '', /MC\.02 does not answer over SSH/);
    assert.deepEqual(dutOf(results, 'MC.02').notRun, [RIG01, RIG02, RIG05]);
    assert.deepEqual(filesRunOn(bench, 'MC.03'), [RIG01, RIG02]);
    assert.ok(!stepsOf(bench).some((step) => step.startsWith('MC.02 ')));
  });
});

describe('a failed file', () => {
  test('[test-rig/02 §4] red twice is `always`', async () => {
    const bench = new FakeRigBench();
    bench.setAttempts('MC.02', RIG05, RED, RED);

    const results = await resultsOf(bench, { suite: 'rig05', dut: 'MC.02' });

    assert.deepEqual(filesRunOn(bench, 'MC.02'), [RIG01, RIG05, RIG05]);
    assert.equal(fileOf(results, 'MC.02', RIG05).result, 'always');
    assert.equal(results.result, 'red');
  });

  test('[test-rig/02 §4] red, then green is `sometimes`, and the run stays failed', async () => {
    const bench = new FakeRigBench();
    bench.setAttempts('MC.02', RIG05, RED, GREEN);

    const results = await resultsOf(bench, { suite: 'rig05', dut: 'MC.02' });

    assert.deepEqual(filesRunOn(bench, 'MC.02'), [RIG01, RIG05, RIG05]);
    assert.equal(fileOf(results, 'MC.02', RIG05).result, 'sometimes');
    assert.equal(results.result, 'red');
  });

  test('[test-rig/02 §4] a green file runs once', async () => {
    const bench = new FakeRigBench();

    const results = await resultsOf(bench, { suite: 'rig05', dut: 'MC.02' });

    assert.deepEqual(filesRunOn(bench, 'MC.02'), [RIG01, RIG05]);
    assert.deepEqual(fileOf(results, 'MC.02', RIG05), {
      file: RIG05,
      result: 'green',
      attempts: [GREEN],
    });
  });

  test('[test-rig/02 §4.4] a red soak does not run again', async () => {
    const bench = new FakeRigBench();
    bench.setAttempts('MC.02', SOAK, RED, GREEN);

    const results = await resultsOf(bench, { suite: 'soak' });

    assert.deepEqual(filesRunOn(bench, 'MC.02'), [RIG01, SOAK]);
    assert.equal(fileOf(results, 'MC.02', SOAK).result, 'once');
    assert.equal(results.result, 'red');
  });

  test('[test-rig/02 §4.4] soak has time for its 22 hours and ends within 24', async () => {
    const bench = new FakeRigBench();
    const deadlines = new Map<string, number>();
    const { tests } = bench.deps;
    const deps: RigJobDeps = {
      ...bench.deps,
      tests: {
        run: (dut, file, deadlineMs) => {
          deadlines.set(file, deadlineMs);
          return tests.run(dut, file, deadlineMs);
        },
      },
    };

    await resultsOf(bench, { suite: 'soak', deps });

    const soakMs = deadlines.get(SOAK) ?? 0;
    assert.ok(soakMs > 22 * HOUR_MS && soakMs < 24 * HOUR_MS, String(soakMs));
  });
});
