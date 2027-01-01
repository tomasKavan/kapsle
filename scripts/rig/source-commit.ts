import { tryCommand, type Ended } from './run-command.ts';

const GIT_TIMEOUT_MS = 60_000;

/** The commit a run tests. */
export interface SourceCommit {
  /** All 40 digits. */
  readonly sha: string;
  /** Whether `origin/main` contains it; an older commit of `main` counts. */
  readonly onMain: boolean;
}

export type SourceCommitResult =
  | { readonly ok: true; readonly commit: SourceCommit }
  | {
      readonly ok: false;
      /** `no-history`: a shallow checkout, or one without `origin/main`. Never taken for a branch. */
      readonly kind: 'no-checkout' | 'no-history';
      readonly message: string;
    };

/** Reads the commit that is checked out in `repo`. */
export async function readSourceCommit(repo: string): Promise<SourceCommitResult> {
  const git = (...args: readonly string[]): Promise<Ended> =>
    tryCommand('git', args, { cwd: repo, timeoutMs: GIT_TIMEOUT_MS });

  const head = await git('rev-parse', '--verify', 'HEAD');
  if (head.code !== 0) {
    return { ok: false, kind: 'no-checkout', message: `${repo} has no commit: ${head.stderr}` };
  }
  const sha = head.stdout.trim();
  const noHistory = (why: string): SourceCommitResult => ({
    ok: false,
    kind: 'no-history',
    message: `cannot tell whether ${sha} is on main: ${why}`,
  });

  const shallow = await git('rev-parse', '--is-shallow-repository');
  if (shallow.stdout.trim() !== 'false') {
    return noHistory('the checkout is shallow, it needs the whole history');
  }
  const ancestor = await git('merge-base', '--is-ancestor', sha, 'refs/remotes/origin/main');
  // 1 means no; any other code is an error, such as a missing origin/main
  if (ancestor.code !== 0 && ancestor.code !== 1) return noHistory(ancestor.stderr.trim());
  return { ok: true, commit: { sha, onMain: ancestor.code === 0 } };
}
