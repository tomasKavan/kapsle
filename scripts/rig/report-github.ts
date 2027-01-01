import type { Api } from '../pm/github.mjs';

/** An issue that has the label that was asked for. Never a pull request. */
export interface LabelledIssue {
  readonly number: number;
  /** `Task`, `Bug`, …; `null` when it has none. */
  readonly type: string | null;
  readonly open: boolean;
  readonly body: string;
}

export interface MergedPull {
  readonly number: number;
  /** It names its Task: `Closes #42`. */
  readonly body: string;
  /** The commit on `main`. */
  readonly mergeCommit: string;
}

export type CommitState = 'success' | 'failure' | 'error' | 'pending';

export interface CommitStatus {
  readonly context: string;
  readonly state: CommitState;
  /** GitHub takes at most 140 characters. */
  readonly description: string;
}

/** No field for a milestone or for `Dev process`: a Bug of the rig gets none (test-rig/03 §6). */
export interface NewBug {
  readonly title: string;
  readonly body: string;
  readonly labels: readonly string[];
}

/**
 * What the job `report` reads and writes in the repository `kapsle`. It gives what GitHub says and
 * decides nothing. A call that fails rejects.
 */
export interface ReportGitHub {
  /** Open and closed ones, all pages. */
  issuesWith(label: string): Promise<readonly LabelledIssue[]>;
  /** Every pull request that was merged into `main`, all pages. */
  mergedPulls(): Promise<readonly MergedPull[]>;
  /** Whether `commit` is `inside` or one of its ancestors. */
  contains(inside: string, commit: string): Promise<boolean>;
  /** The ancestors of `sha`, the nearest first, without `sha`. Reads only as far as it is asked. */
  commitsBefore(sha: string): AsyncIterable<string>;
  /** The newest state of this context; `null` when the commit has none. */
  stateOf(sha: string, context: string): Promise<CommitState | null>;
  setStatus(sha: string, status: CommitStatus): Promise<void>;
  /** Of the type Bug. Gives its number. */
  createBug(bug: NewBug): Promise<number>;
  comment(issue: number, body: string): Promise<void>;
  removeLabel(issue: number, label: string): Promise<void>;
}

/**
 * The real one, over REST.
 *
 * @param api of `makeApi`; its token needs Issues and Commit statuses write, Contents and Pull
 *   requests read (test-rig/03 §1)
 */
export function createReportGitHub(api: Api): ReportGitHub {
  throw new Error(`NotImplemented: createReportGitHub of ${api.repo}`);
}
