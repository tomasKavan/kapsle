import type {
  CommitState,
  CommitStatus,
  LabelledIssue,
  MergedPull,
  NewBug,
  ReportGitHub,
} from './report-github.ts';

export type ReportGitHubCall =
  | { readonly op: 'issuesWith'; readonly label: string }
  | { readonly op: 'mergedPulls' }
  | { readonly op: 'contains'; readonly inside: string; readonly commit: string }
  | { readonly op: 'commitsBefore'; readonly sha: string }
  | { readonly op: 'stateOf'; readonly sha: string; readonly context: string }
  | { readonly op: 'setStatus'; readonly sha: string; readonly status: CommitStatus }
  | { readonly op: 'createBug'; readonly bug: NewBug }
  | { readonly op: 'comment'; readonly issue: number; readonly body: string }
  | { readonly op: 'removeLabel'; readonly issue: number; readonly label: string };

const WRITES: readonly ReportGitHubCall['op'][] = [
  'setStatus',
  'createBug',
  'comment',
  'removeLabel',
];

/** An issue of the fake. A test may change it before the run and read it after. */
export interface FakeIssue {
  readonly number: number;
  type: string | null;
  open: boolean;
  title: string;
  body: string;
  readonly labels: Set<string>;
  readonly comments: string[];
}

interface Fault {
  readonly when: (call: ReportGitHubCall) => boolean;
  readonly error: Error;
}

/**
 * For tests: a repository with a linear `main`. It keeps what is written, so a second run sees the
 * Bugs of the first. A commit or an issue it does not know rejects, as a 404 does.
 */
export class FakeReportGitHub implements ReportGitHub {
  readonly calls: ReportGitHubCall[] = [];
  readonly issues: Map<number, FakeIssue> = new Map<number, FakeIssue>();
  /** The commits of `main`, the oldest first. */
  readonly #main: string[] = [];
  readonly #pulls: MergedPull[] = [];
  /** `<sha> <context>` → the newest status. */
  readonly #statuses = new Map<string, CommitStatus>();
  readonly #faults: Fault[] = [];

  /** The calls that write, in order. */
  get writes(): readonly ReportGitHubCall[] {
    return this.calls.filter(({ op }) => WRITES.includes(op));
  }

  /** Adds commits to the end of `main`. */
  addCommits(...shas: readonly string[]): void {
    this.#main.push(...shas);
  }

  /** An open Task without labels, until `fields` says otherwise. */
  addIssue(
    number: number,
    fields: Partial<Pick<FakeIssue, 'type' | 'open' | 'title' | 'body'>> & {
      readonly labels?: readonly string[];
    } = {},
  ): FakeIssue {
    const { type = 'Task', open = true, title = `issue ${String(number)}`, body = '' } = fields;
    const labels = new Set(fields.labels);
    const issue: FakeIssue = { number, type, open, title, body, labels, comments: [] };
    this.issues.set(number, issue);
    return issue;
  }

  addMergedPull(pull: MergedPull): void {
    this.#pulls.push(pull);
  }

  /** A status from before the run. It is not in `calls`. */
  addStatus(sha: string, state: CommitState, context = 'rig'): void {
    this.#statuses.set(`${sha} ${context}`, { context, state, description: '' });
  }

  statusOf(sha: string, context = 'rig'): CommitStatus | undefined {
    return this.#statuses.get(`${sha} ${context}`);
  }

  /** Every call `when` matches rejects and changes nothing. It is still in `calls`. */
  fail(when: Fault['when'], error: Error = new Error('GitHub: 502')): void {
    this.#faults.push({ when, error });
  }

  issuesWith(label: string): Promise<readonly LabelledIssue[]> {
    return this.#answer({ op: 'issuesWith', label }, () =>
      [...this.issues.values()]
        .filter(({ labels }) => labels.has(label))
        .map(({ number, type, open, body }) => ({ number, type, open, body })),
    );
  }

  mergedPulls(): Promise<readonly MergedPull[]> {
    return this.#answer({ op: 'mergedPulls' }, () => [...this.#pulls]);
  }

  contains(inside: string, commit: string): Promise<boolean> {
    return this.#answer(
      { op: 'contains', inside, commit },
      () => this.#position(commit) <= this.#position(inside),
    );
  }

  async *commitsBefore(sha: string): AsyncGenerator<string> {
    yield* await this.#answer({ op: 'commitsBefore', sha }, () =>
      this.#main.slice(0, this.#position(sha)).reverse(),
    );
  }

  stateOf(sha: string, context: string): Promise<CommitState | null> {
    return this.#answer({ op: 'stateOf', sha, context }, () => {
      this.#position(sha);
      return this.statusOf(sha, context)?.state ?? null;
    });
  }

  setStatus(sha: string, status: CommitStatus): Promise<void> {
    return this.#answer({ op: 'setStatus', sha, status }, () => {
      this.#position(sha);
      this.#statuses.set(`${sha} ${status.context}`, status);
    });
  }

  createBug(bug: NewBug): Promise<number> {
    return this.#answer({ op: 'createBug', bug }, () => {
      const number = Math.max(0, ...this.issues.keys()) + 1;
      this.addIssue(number, { ...bug, type: 'Bug' });
      return number;
    });
  }

  comment(issue: number, body: string): Promise<void> {
    return this.#answer({ op: 'comment', issue, body }, () => {
      this.#issue(issue).comments.push(body);
    });
  }

  removeLabel(issue: number, label: string): Promise<void> {
    return this.#answer({ op: 'removeLabel', issue, label }, () => {
      if (!this.#issue(issue).labels.delete(label)) {
        throw new Error(`#${String(issue)} has no label ${label}: 404`);
      }
    });
  }

  /** Logs the call; what `answer` throws is a rejection. */
  #answer<T>(call: ReportGitHubCall, answer: () => T): Promise<T> {
    this.calls.push(call);
    const fault = this.#faults.find(({ when }) => when(call));
    if (fault !== undefined) return Promise.reject(fault.error);
    return new Promise((resolve) => {
      resolve(answer());
    });
  }

  #position(sha: string): number {
    const at = this.#main.indexOf(sha);
    if (at === -1) throw new Error(`no commit ${sha}: 404`);
    return at;
  }

  #issue(number: number): FakeIssue {
    const issue = this.issues.get(number);
    if (issue === undefined) throw new Error(`no issue ${String(number)}: 404`);
    return issue;
  }
}
