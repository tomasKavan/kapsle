import { causeLineOf, createBugText, type BugCause, type BugFacts } from './bug-text.ts';
import { messageOf } from './message-of.ts';
import { nameOfFailure, redFailuresOf, type RedFailure } from './red-failure.ts';
import type { LabelledIssue, ReportGitHub } from './report-github.ts';
import type { Analysis, Failure } from './rig-analysis.ts';

/** On a Bug that a run found (test-rig/03 §6). */
export const RIG_LABEL = 'rig';
/** New Bugs of one run (test-rig/03 §6). A comment on an open one does not count. */
export const MAX_BUGS = 5;

/** The `result` of its `results` is `red`. */
export interface RedRun extends BugFacts {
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
 * text from outside goes through `createRedact` and is then cut below the limit of GitHub. What comes
 * from a log or from the Analyst cannot leave its code block or mention a user.
 *
 * @returns what failed, one line each. A Bug that fails does not stop the others.
 */
export async function reportBugs(run: RedRun, github: ReportGitHub): Promise<readonly string[]> {
  const causes = causesOf(redFailuresOf(run.results), run.analysis);
  if (causes.length === 0) return ['Bug: the run is red, but nothing in it failed'];

  const problems: string[] = [];
  const attempt = async (cause: BugCause, write: () => Promise<unknown>): Promise<void> => {
    try {
      await write();
    } catch (error) {
      const names = cause.failures.map(nameOfFailure).join(', ');
      problems.push(`Bug of ${names}: ${messageOf(error)}`);
    }
  };

  let open: readonly LabelledIssue[] = [];
  try {
    const issues = await github.issuesWith(RIG_LABEL);
    open = issues.filter((issue) => issue.type === 'Bug' && issue.open);
  } catch (error) {
    // a second Bug for a cause is better than none
    problems.push(`open Bugs: ${messageOf(error)}`);
  }

  const text = createBugText(run);
  const fresh: BugCause[] = [];
  for (const cause of causes) {
    const bug = openBugOf(cause, open);
    if (bug === undefined) fresh.push(cause);
    else await attempt(cause, () => github.comment(bug.number, text.body(cause)));
  }
  for (const [i, cause] of fresh.slice(0, MAX_BUGS).entries()) {
    const rest = i === MAX_BUGS - 1 ? fresh.slice(MAX_BUGS) : [];
    await attempt(cause, () =>
      github.createBug({
        title: text.title(cause),
        body: text.body(cause, rest),
        labels: [RIG_LABEL],
      }),
    );
  }
  return problems;
}

function causesOf(
  failures: readonly RedFailure[],
  analysis: Analysis | undefined,
): readonly BugCause[] {
  const left = new Set(failures);
  const take = (isWanted: (failure: RedFailure) => boolean): readonly RedFailure[] => {
    const taken = [...left].filter(isWanted);
    for (const one of taken) left.delete(one);
    return taken;
  };
  const causes: BugCause[] = (analysis?.causes ?? []).map((analysed) => ({
    failures: take((one) => analysed.failures.some((named) => isSame(named, one))),
    analysed,
  }));
  for (const name of new Set([...left].map(nameOfFailure))) {
    causes.push({ failures: take((one) => nameOfFailure(one) === name), analysed: undefined });
  }
  return causes.filter((cause) => cause.failures.length > 0);
}

const isSame = (named: Failure, failure: RedFailure): boolean =>
  named.dut === failure.dut && named.file === (failure.kind === 'dut' ? null : failure.result.file);

function openBugOf(cause: BugCause, open: readonly LabelledIssue[]): LabelledIssue | undefined {
  const line = causeLineOf(cause);
  return (
    open.find(({ number }) => number === cause.analysed?.openBug) ??
    // an edit in the browser ends the lines with \r\n
    open.find(({ body }) => body.split(/\r?\n/, 1)[0] === line)
  );
}
