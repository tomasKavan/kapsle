import type { DutName } from '@kapsle/rig';

import type { LastGreen } from './last-green.ts';
import type { ReportGitHub } from './report-github.ts';
import type { Analysis } from './rig-analysis.ts';
import type { Reading, RigResults } from './rig-results.ts';

/** On a Bug that a run found (test-rig/03 §6). */
export const RIG_LABEL = 'rig';
/** New Bugs of one run (test-rig/03 §6). A comment on an open one does not count. */
export const MAX_BUGS = 5;

export interface RedRun {
  /** Its `result` is `red`. */
  readonly results: RigResults;
  /** The text of the journal of each DUT. */
  readonly journals: ReadonlyMap<DutName, Reading<string>>;
  readonly lastGreen: LastGreen;
  /** `undefined`: each Bug has its first two sections only. */
  readonly analysis: Analysis | undefined;
}

/**
 * Opens the Bugs of a red run (test-rig/03 §6), one for each cause:
 *
 * 1. the causes of the Analyst, in their order. A failure the run does not have is ignored; one that
 *    is named twice belongs to the first cause; a cause without a failure is left out
 * 2. each failed file that no cause names, both DUTs together, and each such DUT
 *
 * The first line of a Bug is hidden and names the files and DUTs of its cause, sorted:
 *
 *     <!-- rig-cause: rig06-extension-lost -->
 *     <!-- rig-cause: MC.02 rig02-relays -->      the DUT itself, and a file
 *
 * An open Bug with the label `rig` is the same cause when the Analyst names it or when it has the
 * same line; it gets the text as a comment. After `MAX_BUGS` new Bugs the last one lists the rest.
 *
 * `Evidence` without the Analyst is the last 20 lines of the journal of each DUT of the cause. Every
 * text goes through `createRedact` and is then cut below the limit of GitHub. What comes from a log
 * or from the Analyst cannot leave its code block or mention a user.
 *
 * @returns what failed, one line each. A Bug that fails does not stop the others.
 */
export function reportBugs(run: RedRun, github: ReportGitHub): Promise<readonly string[]> {
  return Promise.reject(
    new Error(
      `NotImplemented: reportBugs of ${run.results.commit.sha} with ${typeof github.createBug}`,
    ),
  );
}
