import { z } from 'zod';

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

/** The largest page GitHub gives. */
const PER_PAGE = 100;

const Issues = z.array(
  z.object({
    number: z.number(),
    type: z.object({ name: z.string() }).nullish(),
    state: z.enum(['open', 'closed']),
    body: z.string().nullish(),
    /** Only a pull request has it: GitHub lists both as issues. */
    pull_request: z.unknown().optional(),
  }),
);
const Pulls = z.array(
  z.object({
    number: z.number(),
    body: z.string().nullish(),
    merged_at: z.string().nullable(),
    merge_commit_sha: z.string().nullable(),
  }),
);
const Commits = z.array(z.object({ sha: z.string() }));
const Comparison = z.object({ status: z.enum(['ahead', 'behind', 'identical', 'diverged']) });
const Statuses = z.array(
  z.object({
    context: z.string(),
    state: z.enum(['success', 'failure', 'error', 'pending']),
  }),
);
const Created = z.object({ number: z.number() });

/**
 * The real one, over REST.
 *
 * @param api of `makeApi`; its token needs Issues and Commit statuses write, Contents and Pull
 *   requests read (test-rig/03 §1)
 */
export function createReportGitHub(api: Api): ReportGitHub {
  return {
    issuesWith: async (label) => {
      const query = `state=all&labels=${encodeURIComponent(label)}`;
      const issues = Issues.parse(await api.list(`/issues?${query}`));
      return issues
        .filter((issue) => issue.pull_request === undefined)
        .map(({ number, type, state, body }) => ({
          number,
          type: type?.name ?? null,
          open: state === 'open',
          body: body ?? '',
        }));
    },

    mergedPulls: async () => {
      const pulls = Pulls.parse(await api.list('/pulls?state=closed&base=main'));
      return pulls
        .filter((pull) => pull.merged_at !== null)
        .map(({ number, body, merge_commit_sha: mergeCommit }) => {
          if (mergeCommit === null) throw new Error(`#${String(number)} has no merge commit`);
          return { number, body: body ?? '', mergeCommit };
        });
    },

    contains: async (inside, commit) => {
      const comparison = await api.get(`/compare/${commit}...${inside}?per_page=1`);
      const { status } = Comparison.parse(comparison);
      return status === 'ahead' || status === 'identical';
    },

    commitsBefore: async function* (sha) {
      for (let page = 1; ; page++) {
        const query = `sha=${sha}&per_page=${String(PER_PAGE)}&page=${String(page)}`;
        const commits = Commits.parse(await api.get(`/commits?${query}`));
        for (const commit of commits) if (commit.sha !== sha) yield commit.sha;
        if (commits.length < PER_PAGE) return;
      }
    },

    stateOf: async (sha, context) => {
      // GitHub gives the newest first
      const statuses = Statuses.parse(await api.list(`/commits/${sha}/statuses`));
      return statuses.find((status) => status.context === context)?.state ?? null;
    },

    setStatus: async (sha, status) => {
      await api.post(`/statuses/${sha}`, status);
    },

    createBug: async (bug) =>
      Created.parse(await api.post('/issues', { ...bug, type: 'Bug' })).number,

    comment: async (issue, body) => {
      await api.post(`/issues/${String(issue)}/comments`, { body });
    },

    removeLabel: async (issue, label) => {
      await api.del(`/issues/${String(issue)}/labels/${encodeURIComponent(label)}`);
    },
  };
}
