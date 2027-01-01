import type { ReportGitHub } from './report-github.ts';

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
export function markVerified(sha: string, github: ReportGitHub): Promise<readonly string[]> {
  return Promise.reject(
    new Error(`NotImplemented: markVerified of ${sha} with ${typeof github.comment}`),
  );
}
