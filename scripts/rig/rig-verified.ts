import { messageOf } from './message-of.ts';
import type { LabelledIssue, MergedPull, ReportGitHub } from './report-github.ts';

/** On a Task whose change must be seen on hardware (test-rig/03 §5). */
export const NEEDS_RIG = 'needs-rig';

/**
 * After a green full run of both DUTs on `main` (test-rig/03 §5): comments `Verified on the rig,
 * <sha>` on each closed Task that `sha` contains, then removes its label `needs-rig`. The merge
 * commits of a Task are those of the merged pull requests that say `Closes #<task>`; `sha` must
 * contain all of them. Any other issue keeps the label.
 *
 * The comment goes first: when it fails, the label stays for the next run.
 *
 * @param sha the tested commit, all 40 digits; the comment has them all
 * @returns what failed, one line each. A Task that fails does not stop the others.
 */
export async function markVerified(sha: string, github: ReportGitHub): Promise<readonly string[]> {
  let tasks: readonly LabelledIssue[];
  let pulls: readonly MergedPull[];
  try {
    const issues = await github.issuesWith(NEEDS_RIG);
    tasks = issues.filter(({ type, open }) => type === 'Task' && !open);
    pulls = await github.mergedPulls();
  } catch (error) {
    return [`${NEEDS_RIG}: ${messageOf(error)}`];
  }
  const problems: string[] = [];
  for (const { number } of tasks) {
    try {
      if (!(await containsAll(sha, pullsOf(number, pulls), github))) continue;
      await github.comment(number, `Verified on the rig, ${sha}`);
      await github.removeLabel(number, NEEDS_RIG);
    } catch (error) {
      problems.push(`${NEEDS_RIG} of #${String(number)}: ${messageOf(error)}`);
    }
  }
  return problems;
}

/** The same match as `prOf` of `scripts/pm/github.mjs`. */
function pullsOf(task: number, pulls: readonly MergedPull[]): readonly MergedPull[] {
  const closes = new RegExp(`\\bCloses #${String(task)}\\b`, 'i');
  return pulls.filter(({ body }) => closes.test(body));
}

/** False without a pull request: then nothing says that the change is in `sha`. */
async function containsAll(
  sha: string,
  pulls: readonly MergedPull[],
  github: ReportGitHub,
): Promise<boolean> {
  for (const { mergeCommit } of pulls) {
    if (!(await github.contains(sha, mergeCommit))) return false;
  }
  return pulls.length > 0;
}
