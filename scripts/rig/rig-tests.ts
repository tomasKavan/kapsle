import { spawn } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { DutName } from '@kapsle/rig';
import { z } from 'zod';

import type { FailedTest, FileAttempt } from './rig-results.ts';
import { childEnv } from './run-command.ts';

/** Starts the rig tests. */
export interface RigTests {
  /**
   * Runs one file once. A test that fails, no end before the deadline and no readable result are all
   * an attempt that is not green. Rejects only when vitest cannot be started at all.
   *
   * @param file `rig05-extensions.test.ts`
   */
  run(dut: DutName, file: string, deadlineMs: number): Promise<FileAttempt>;
}

/** What is kept of the output: enough for an error and its stack. */
const TAIL_CHARS = 8_000;

/** What we read of the JSON reporter of vitest. */
const Report = z.object({
  testResults: z.array(
    z.object({
      /** The path of the file. */
      name: z.string(),
      status: z.string(),
      /** The first error outside a test. */
      message: z.string(),
      assertionResults: z.array(
        z.object({
          ancestorTitles: z.array(z.string()),
          title: z.string(),
          status: z.string(),
          failureMessages: z.array(z.string()),
        }),
      ),
    }),
  ),
});
type Report = z.infer<typeof Report>;

/**
 * The real one. Each call is one process, started by this `node` in `root` with `KAPSLE_RIG_DUT`:
 *
 *     node node_modules/vitest/vitest.mjs run --project e2e-rig … <file>
 *
 * It gets no token of the environment (`run-command.ts`). At the deadline it is stopped with its
 * workers, since they would go on moving the rig. A run that did not execute `file` is not green.
 *
 * @param root the unpacked archive (`rig-archive.ts`)
 */
export function createRigTests(root: string): RigTests {
  return {
    run: async (dut, file, deadlineMs) => {
      // new for each run, so no result of an earlier one is read
      const dir = await mkdtemp(path.join(tmpdir(), 'rig-run-'));
      try {
        const report = path.join(dir, 'report.json');
        // a whole path: vitest takes anything else as a part of a name
        const test = path.join(root, 'tests/e2e/rig', file);
        const ended = await runVitest(root, dut, test, report, deadlineMs);
        if (ended.timedOut) {
          return red([], `no end within ${String(deadlineMs)} ms\n${ended.tail}`);
        }
        return attemptOf(await readReport(report), test, ended);
      } finally {
        await rm(dir, { recursive: true, force: true });
      }
    },
  };
}

interface VitestEnd {
  readonly timedOut: boolean;
  /** `null` when a signal ended it. */
  readonly code: number | null;
  /** The end of its output. */
  readonly tail: string;
}

function runVitest(
  root: string,
  dut: DutName,
  test: string,
  report: string,
  deadlineMs: number,
): Promise<VitestEnd> {
  const args = [
    path.join(root, 'node_modules/vitest/vitest.mjs'),
    ...['run', '--project', 'e2e-rig'],
    // `default` prints the errors that no test catches, which the JSON does not have
    ...['--reporter=default', '--reporter=json', `--outputFile.json=${report}`],
    test,
  ];
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: { ...childEnv(), KAPSLE_RIG_DUT: dut, NO_COLOR: '1' },
      // a process group of its own, so that its workers are stopped with it
      detached: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let tail = '';
    for (const stream of [child.stdout, child.stderr]) {
      stream.setEncoding('utf8').on('data', (text: string) => {
        tail = `${tail}${text}`.slice(-TAIL_CHARS);
      });
    }
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      if (child.pid !== undefined) killGroup(child.pid);
    }, deadlineMs);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    // `close`, not `exit`: a worker that is left holds the pipes open
    child.once('close', (code) => {
      clearTimeout(timer);
      resolve({ timedOut, code, tail: tail.trim() });
    });
  });
}

function killGroup(pid: number): void {
  try {
    process.kill(-pid, 'SIGKILL');
  } catch (error) {
    // it ended by itself just now
    if (!(error instanceof Error && 'code' in error && error.code === 'ESRCH')) throw error;
  }
}

/** `undefined`: there is none, or it is not the JSON of vitest. */
async function readReport(file: string): Promise<Report | undefined> {
  try {
    return Report.parse(JSON.parse(await readFile(file, 'utf8')));
  } catch {
    return undefined; // the caller reports it, with the output of the run
  }
}

function attemptOf(
  report: Report | undefined,
  test: string,
  { code, tail }: VitestEnd,
): FileAttempt {
  const ended = `vitest ended with ${String(code)}`;
  if (report === undefined) return red([], `${ended} and left no readable result\n${tail}`);
  const result = report.testResults.find(({ name }) => name === test);
  if (result === undefined) return red([], `${ended} and did not run ${test}\n${tail}`);

  const { message, assertionResults } = result;
  const failedTests = assertionResults
    .filter(({ status }) => status === 'failed')
    .map(({ ancestorTitles, title, failureMessages }) => ({
      title: [...ancestorTitles, title].filter((one) => one !== '').join(' > '),
      message: failureMessages.join('\n'),
    }));
  if (message !== '') return red(failedTests, message);
  if (failedTests.length > 0) return red(failedTests);
  if (code !== 0 || result.status !== 'passed') return red([], `${ended}\n${tail}`);
  if (!assertionResults.some(({ status }) => status === 'passed')) {
    return red([], `no test of ${test} ran`);
  }
  return { green: true };
}

const red = (failedTests: readonly FailedTest[], problem?: string): FileAttempt => ({
  green: false,
  failedTests,
  ...(problem === undefined ? {} : { problem: problem.trim() }),
});
