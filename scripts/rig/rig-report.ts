import type { LastGreen } from './last-green.ts';
import type { ReportGitHub } from './report-github.ts';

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
export function planReport(dir: string, github: ReportGitHub): Promise<ReportPlan> {
  return Promise.reject(
    new Error(`NotImplemented: planReport of ${dir} with ${typeof github.stateOf}`),
  );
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
export function runReport(options: ReportOptions, github: ReportGitHub): Promise<ReportResult> {
  return Promise.reject(
    new Error(`NotImplemented: runReport of ${options.dir} with ${typeof github.setStatus}`),
  );
}
