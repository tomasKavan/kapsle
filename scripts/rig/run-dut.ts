import type { DutSsh, Rig } from '@kapsle/rig';

import { cleanDut } from './clean-dut.ts';
import { createDutShell } from './dut-shell.ts';
import { readHiddenOfDut } from './hidden-of-dut.ts';
import { messageOf } from './message-of.ts';
import { readCursor, readDut, unreadDut } from './read-dut.ts';
import type { DutResult, FileAttempt, FileResult, Hidden } from './rig-results.ts';
import { SOAK_FILE, type DutPlan } from './rig-suite.ts';
import type { RigTests } from './rig-tests.ts';

// Our own choice, not measured: generous upper bounds. Soak runs 22 hours, and with two tries of
// rig01 before it the job stays below 24 hours, the longest life of its token (test-rig/02 §4.4).
const FILE_DEADLINE_MS = 30 * 60_000;
const SOAK_DEADLINE_MS = 22.5 * 60 * 60_000;

export interface DutRunDeps {
  readonly rig: Pick<Rig, 'use'>;
  readonly ssh: DutSsh;
  readonly tests: RigTests;
}

export interface DutRun {
  /** Here `journal` is the text, not a file. */
  readonly result: DutResult;
  readonly hidden: Hidden;
}

/** Use, clean, tests and read of one DUT (test-rig/03 §3). Never rejects. */
export async function runDut({ dut, files }: DutPlan, deps: DutRunDeps): Promise<DutRun> {
  try {
    await deps.rig.use(dut);
  } catch (error) {
    const problem = messageOf(error);
    return {
      result: { dut, files: [], notRun: files, problem, ...unreadDut(problem) },
      hidden: await readHiddenOfDut(dut, undefined),
    };
  }
  const shell = createDutShell(deps.ssh, dut);
  const cursor = await readCursor(shell);
  // before the tests: a red one may leave a DUT that is silent
  const hidden = await readHiddenOfDut(dut, shell);
  const problem = await cleanDut(shell);
  const done = problem === undefined ? await runFiles({ dut, files }, deps.tests) : [];
  const result: DutResult = {
    dut,
    files: done,
    notRun: files.slice(done.length),
    ...(problem === undefined ? {} : { problem }),
    ...(await readDut(shell, cursor)),
  };
  return { result, hidden };
}

/** Runs the files in order; only the first one, `rig01`, stops the others. */
async function runFiles({ dut, files }: DutPlan, tests: RigTests): Promise<FileResult[]> {
  const done: FileResult[] = [];
  for (const file of files) {
    const result = await runFile(file, (deadlineMs) => tests.run(dut, file, deadlineMs));
    done.push(result);
    if (done.length === 1 && result.attempts.at(-1)?.green !== true) break;
  }
  return done;
}

async function runFile(
  file: string,
  run: (deadlineMs: number) => Promise<FileAttempt>,
): Promise<FileResult> {
  const isSoak = file === SOAK_FILE;
  const attempt = async (): Promise<FileAttempt> => {
    try {
      return await run(isSoak ? SOAK_DEADLINE_MS : FILE_DEADLINE_MS);
    } catch (error) {
      return { green: false, failedTests: [], problem: messageOf(error) };
    }
  };
  const first = await attempt();
  if (first.green) return { file, result: 'green', attempts: [first] };
  if (isSoak) return { file, result: 'once', attempts: [first] };
  const second = await attempt();
  return { file, result: second.green ? 'sometimes' : 'always', attempts: [first, second] };
}
