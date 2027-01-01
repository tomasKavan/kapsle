import { findLastGreen, STATUS_CONTEXT, type LastGreen } from './last-green.ts';
import { messageOf } from './message-of.ts';
import { readJournals } from './read-journals.ts';
import { readResults } from './read-results.ts';
import type { CommitStatus, ReportGitHub } from './report-github.ts';
import { readAnalysis } from './rig-analysis.ts';
import { reportBugs } from './rig-bug.ts';
import type { RigResults } from './rig-results.ts';
import { markVerified } from './rig-verified.ts';

export type ReportPlan =
  /** The run asks for no Bug, so the Analyst has nothing to do. */
  | { readonly ok: true; readonly bug: false }
  | {
      readonly ok: true;
      readonly bug: true;
      /** The tested commit. */
      readonly sha: string;
      readonly lastGreen: LastGreen;
    }
  /** `results.json` cannot be read. */
  | { readonly ok: false; readonly message: string };

/**
 * Says whether the Analyst must run before `runReport`, and since which commit it has to look.
 * Writes nothing.
 *
 * @param dir the archive of the job `rig`, unpacked
 */
export async function planReport(dir: string, github: ReportGitHub): Promise<ReportPlan> {
  const read = await readResults(dir);
  if (!read.ok) return read;
  if (!needsBug(read.results)) return { ok: true, bug: false };
  const { sha } = read.results.commit;
  return { ok: true, bug: true, sha, lastGreen: await findLastGreen(sha, github) };
}

export interface ReportOptions {
  /** The archive of the job `rig`, unpacked. */
  readonly dir: string;
  /** What the Analyst left (`rig-analysis.ts`); `undefined` when it did not run. */
  readonly analysisFile: string | undefined;
}

export type ReportResult =
  /** All that the run asks for is written, which may be nothing. Also after a red run. */
  | { readonly ok: true }
  /** One line for each step that failed; the other steps are done. Only for the private log. */
  | { readonly ok: false; readonly problems: readonly string[] };

/**
 * The job `report` of a rig run, the table of test-rig/03 §4:
 *
 *     full run of both DUTs on `main`, green   status `success`, `markVerified`
 *     the same, red                            status `failure`, `reportBugs`
 *     any other run on `main`, red             `reportBugs`
 *     anything else                            nothing
 *
 * The status has the context `rig` and the text `full run green · files <checksum>` or `full run red
 * · files <checksum>`, with all 64 digits (basics/08 §3). Without a readable `results.json` nothing
 * is written.
 */
export async function runReport(
  options: ReportOptions,
  github: ReportGitHub,
): Promise<ReportResult> {
  const read = await readResults(options.dir);
  if (!read.ok) return { ok: false, problems: [read.message] };
  const { results } = read;

  const problems: string[] = [];
  if (setsStatus(results)) {
    problems.push(...(await setStatus(results, github)));
    if (results.result === 'green') {
      problems.push(...(await markVerified(results.commit.sha, github)));
    }
  }
  if (needsBug(results)) problems.push(...(await openBugs(results, options, github)));
  return problems.length === 0 ? { ok: true } : { ok: false, problems };
}

const needsBug = ({ commit, result }: RigResults): boolean => commit.onMain && result === 'red';

const setsStatus = ({ commit, suite, duts, result }: RigResults): boolean =>
  commit.onMain &&
  suite === 'full' &&
  duts.includes('MC.02') &&
  duts.includes('MC.03') &&
  result !== 'rig broken';

async function setStatus(
  { commit, result, checksum }: RigResults,
  github: ReportGitHub,
): Promise<readonly string[]> {
  const status: CommitStatus = {
    context: STATUS_CONTEXT,
    state: result === 'green' ? 'success' : 'failure',
    description: `full run ${result} · files ${checksum}`,
  };
  try {
    await github.setStatus(commit.sha, status);
    return [];
  } catch (error) {
    return [`commit status: ${messageOf(error)}`];
  }
}

async function openBugs(
  results: RigResults,
  { dir, analysisFile }: ReportOptions,
  github: ReportGitHub,
): Promise<readonly string[]> {
  const lastGreen = await findLastGreen(results.commit.sha, github);
  const analysis = analysisFile === undefined ? undefined : await readAnalysis(analysisFile);
  const journals = await readJournals(dir, results);
  const problems = await reportBugs({ results, journals, lastGreen, analysis }, github);
  return lastGreen.kind === 'unknown' ? [lastGreen.message, ...problems] : problems;
}
