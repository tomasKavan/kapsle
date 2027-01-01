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
export function readSourceCommit(repo: string): Promise<SourceCommitResult> {
  return Promise.reject(new Error(`NotImplemented: readSourceCommit(${repo})`));
}
