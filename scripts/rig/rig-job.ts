import { mkdir, writeFile } from 'node:fs/promises';
import { isIP } from 'node:net';
import path from 'node:path';

import type { DutEntry, DutName, DutSsh, Rig, SelfCheck } from '@kapsle/rig';

import { readHiddenOfDut } from './hidden-of-dut.ts';
import { messageOf } from './message-of.ts';
import { readArchive } from './read-archive.ts';
import { RESULTS_FILE, type DutResult, type Hidden, type RigResults } from './rig-results.ts';
import { planRigRun, type DutPlan } from './rig-suite.ts';
import type { RigTests } from './rig-tests.ts';
import { runDut, type DutRun } from './run-dut.ts';

export interface RigJobOptions {
  /** The unpacked archive (`rig-archive.ts`). */
  readonly root: string;
  /** The directory for `report`: `results.json` and the journals. Made when it is missing. */
  readonly outDir: string;
  /** As in `RigRequest`. */
  readonly suite: string;
  /** As in `RigRequest`. */
  readonly dut: string;
}

/** The rig of `rig.yaml`. */
export type OpenedRig =
  | {
      readonly ok: true;
      readonly rig: Pick<Rig, 'use' | 'selfCheck' | 'reset'>;
      readonly ssh: DutSsh;
      readonly duts: Readonly<Record<DutName, Pick<DutEntry, 'host'>>>;
    }
  /** One line for each problem of the file. */
  | { readonly ok: false; readonly problems: readonly string[] };

export interface RigJobDeps {
  /** Reads `rig.yaml`. Moves nothing. */
  readonly openRig: () => Promise<OpenedRig>;
  readonly tests: RigTests;
  /** What to hide of the host itself. */
  readonly readHost: () => Promise<Hidden>;
}

/**
 * - `files-refused`: `root` holds no `commit.json` or its release files do not match `SHA256SUMS`
 * - `suite-refused`: `planRigRun` refused
 * - `rig-file-refused`: `rig.yaml` is missing or wrong; `message` holds every problem
 */
export type RigJobRefusal = 'files-refused' | 'suite-refused' | 'rig-file-refused';

export type RigJobResult =
  /** The run ended, green or not, and `outDir` is written. */
  | { readonly ok: true; readonly results: RigResults }
  /** Nothing was moved and `outDir` is not written. */
  | { readonly ok: false; readonly kind: RigJobRefusal; readonly message: string };

/**
 * The job `rig` of a rig run (test-rig/03 §3):
 *
 *     reset → self-check → for each DUT: use, clean, tests, read → reset
 *
 * A failure of the rig, a DUT or a test is in the results and does not reject. The last reset runs
 * after every failure. A file that is red runs once more, except `soak`; when `rig01` stays red, the
 * other files of this DUT do not run. What a DUT knows is read before the next one is used, which
 * cuts its power. Rejects when `outDir` cannot be written, after the last reset.
 */
export async function runRigJob(options: RigJobOptions, deps: RigJobDeps): Promise<RigJobResult> {
  const { root, outDir, suite, dut } = options;
  const archive = await readArchive(root);
  if (!archive.ok) return refused('files-refused', archive.message);
  const planned = planRigRun({ suite, dut, files: archive.testFiles });
  if (!planned.ok) return refused('suite-refused', planned.message);
  const opened = await deps.openRig();
  if (!opened.ok) return refused('rig-file-refused', opened.problems.join('\n'));

  const { plan } = planned;
  const moved = await moveRig(plan, opened, deps.tests);
  const results: RigResults = {
    commit: archive.commit,
    checksum: archive.checksum,
    suite,
    duts: plan.map((one) => one.dut),
    result: resultOf(moved),
    problems: moved.problems,
    selfCheck: moved.selfCheck,
    runs: moved.runs.map(({ result }) => withJournalFile(result)),
    hide: joinHidden([
      await hiddenOfHost(deps.readHost),
      // of both DUTs, whatever the run: the self-check may name them
      ...Object.values(opened.duts).map(hiddenOfLogin),
      ...(await hiddenOfDuts(plan, moved.runs)),
    ]),
  };
  await writeResults(outDir, results, moved.runs);
  return { ok: true, results };
}

const refused = (kind: RigJobRefusal, message: string): RigJobResult => ({
  ok: false,
  kind,
  message,
});

interface Moved {
  /** `null` when it gave no result, or did not run after a failed reset. */
  readonly selfCheck: SelfCheck | null;
  readonly problems: readonly string[];
  readonly runs: readonly DutRun[];
}

/** All that moves the rig, from the first reset to the last. */
async function moveRig(
  plan: readonly DutPlan[],
  { rig, ssh }: Extract<OpenedRig, { readonly ok: true }>,
  tests: RigTests,
): Promise<Moved> {
  const problems: string[] = [];
  const runs: DutRun[] = [];
  let selfCheck: SelfCheck | null = null;
  let step = 'reset';
  try {
    await rig.reset();
    step = 'self-check';
    selfCheck = await rig.selfCheck();
    step = 'tests';
    if (selfCheck.ok) {
      for (const one of plan) runs.push(await runDut(one, { rig, ssh, tests }));
    }
  } catch (error) {
    problems.push(`${step}: ${messageOf(error)}`);
  }
  try {
    await rig.reset();
  } catch (error) {
    problems.push(`last reset: ${messageOf(error)}`);
  }
  return { selfCheck, problems, runs };
}

function resultOf({ selfCheck, problems, runs }: Moved): RigResults['result'] {
  if (selfCheck?.ok !== true) return 'rig broken';
  const isGreen = ({ result }: DutRun): boolean =>
    result.problem === undefined &&
    result.notRun.length === 0 &&
    result.files.every((file) => file.result === 'green');
  if (!runs.every(isGreen)) return 'red';
  return problems.length === 0 ? 'green' : 'rig broken';
}

async function hiddenOfHost(readHost: RigJobDeps['readHost']): Promise<Hidden> {
  try {
    return await readHost();
  } catch (error) {
    const unread = [`addresses, host name and serial number of the host: ${messageOf(error)}`];
    return { addresses: [], hostNames: [], serialNumbers: [], unread };
  }
}

/** `host` of `rig.yaml` is an address or a name. */
const hiddenOfLogin = ({ host }: Pick<DutEntry, 'host'>): Hidden => ({
  addresses: isIP(host) === 0 ? [] : [host],
  hostNames: isIP(host) === 0 ? [host] : [],
  serialNumbers: [],
  unread: [],
});

const hiddenOfDuts = (plan: readonly DutPlan[], runs: readonly DutRun[]): Promise<Hidden[]> =>
  Promise.all(
    plan.map(
      async ({ dut }) =>
        runs.find(({ result }) => result.dut === dut)?.hidden ??
        (await readHiddenOfDut(dut, undefined)),
    ),
  );

function joinHidden(all: readonly Hidden[]): Hidden {
  const join = (key: keyof Hidden): string[] => [...new Set(all.flatMap((one) => one[key]))];
  return {
    addresses: join('addresses'),
    hostNames: join('hostNames'),
    serialNumbers: join('serialNumbers'),
    unread: join('unread'),
  };
}

const journalFile = (dut: DutName): string => `${dut}/journal.log`;

const withJournalFile = (result: DutResult): DutResult => ({
  ...result,
  journal: result.journal.ok ? { ok: true, value: journalFile(result.dut) } : result.journal,
});

async function writeResults(
  outDir: string,
  results: RigResults,
  runs: readonly DutRun[],
): Promise<void> {
  await mkdir(outDir, { recursive: true });
  for (const { result } of runs) {
    if (!result.journal.ok) continue;
    const file = path.join(outDir, journalFile(result.dut));
    await mkdir(path.dirname(file), { recursive: true });
    await writeFile(file, result.journal.value);
  }
  await writeFile(path.join(outDir, RESULTS_FILE), `${JSON.stringify(results, null, 2)}\n`);
}
