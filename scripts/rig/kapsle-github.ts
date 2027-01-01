/** A run of a workflow, with what tells a run of `main` from one of a pull request or a fork. */
export interface WorkflowRun {
  readonly id: number;
  /** The file of the workflow: `.github/workflows/main.yml`. */
  readonly workflow: string;
  /** `push`, `pull_request`, … */
  readonly event: string;
  readonly headSha: string;
  /** `null` when GitHub does not say it. */
  readonly headBranch: string | null;
  /** `owner/name`; of a fork it is the fork. `null` when that repository is deleted. */
  readonly headRepository: string | null;
}

export interface Artifact {
  readonly id: number;
  readonly name: string;
  readonly expired: boolean;
  /** ISO 8601, UTC. */
  readonly createdAt: string;
}

/**
 * What the job `build` reads from the repository `tomasKavan/kapsle`. It gives what GitHub says and
 * chooses nothing. A call that fails rejects.
 */
export interface KapsleGitHub {
  /** Every run for the commit, of any workflow. */
  runsOf(sha: string): Promise<readonly WorkflowRun[]>;
  artifactsOf(runId: number): Promise<readonly Artifact[]>;
  /** Puts the files of the artifact into the existing directory `dir`. */
  download(artifactId: number, dir: string): Promise<void>;
}

export interface KapsleGitHubOptions {
  /** Needs Actions read. */
  readonly token: string;
  /** The global one by default. */
  readonly fetch?: typeof fetch;
}

/** The real one, over REST. */
export function createKapsleGitHub(options: KapsleGitHubOptions): KapsleGitHub {
  throw new Error(`NotImplemented: createKapsleGitHub(${Object.keys(options).join(', ')})`);
}
