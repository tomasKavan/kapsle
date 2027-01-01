import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

// The copy of the packages. Declared in the root too, it would pass the layering check (`npm run
// layering`) in a package that does not declare it.
import { z } from 'zod';

import { runCommand } from './run-command.ts';

const ACTIONS = 'https://api.github.com/repos/tomasKavan/kapsle/actions';
/** The largest page GitHub gives. */
const PER_PAGE = 100;
// Our own choice, not measured: generous upper bounds.
const ASK_TIMEOUT_MS = 30_000;
const DOWNLOAD_TIMEOUT_MS = 10 * 60_000;
const UNZIP_TIMEOUT_MS = 60_000;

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
  /** The runs for the commit, of any workflow; at least every one that a push started. */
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

const RunsPage = z.object({
  workflow_runs: z.array(
    z.object({
      id: z.number(),
      path: z.string(),
      event: z.string(),
      head_sha: z.string(),
      head_branch: z.string().nullable(),
      head_repository: z.object({ full_name: z.string() }).nullable(),
    }),
  ),
});

const ArtifactsPage = z.object({
  artifacts: z.array(
    z.object({
      id: z.number(),
      name: z.string(),
      expired: z.boolean(),
      created_at: z.iso.datetime(),
    }),
  ),
});

/** The real one, over REST. */
export function createKapsleGitHub(options: KapsleGitHubOptions): KapsleGitHub {
  const send = options.fetch ?? fetch;

  const get = async (url: string, timeoutMs: number): Promise<Response> => {
    const response = await send(url, {
      headers: {
        accept: 'application/vnd.github+json',
        authorization: `Bearer ${options.token}`,
        'x-github-api-version': '2022-11-28',
      },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) throw new Error(`GET ${url}: HTTP ${String(response.status)}`);
    return response;
  };

  /** Reads every page of a list; `itemsOf` takes the items out of one. */
  const list = async <T>(
    at: string,
    query: Readonly<Record<string, string>>,
    itemsOf: (body: unknown) => readonly T[],
  ): Promise<readonly T[]> => {
    const all: T[] = [];
    for (let page = 1; ; page++) {
      const search = new URLSearchParams({
        ...query,
        per_page: String(PER_PAGE),
        page: String(page),
      });
      const response = await get(`${ACTIONS}${at}?${search.toString()}`, ASK_TIMEOUT_MS);
      const items = itemsOf(await response.json());
      all.push(...items);
      if (items.length < PER_PAGE) return all;
    }
  };

  return {
    runsOf: async (sha) => {
      // Only those of a push: GitHub gives at most 1000, and the scheduled runs of `pm` count for
      // the newest commit of main too.
      const query = { head_sha: sha, event: 'push' };
      const runs = await list('/runs', query, (body) => RunsPage.parse(body).workflow_runs);
      return runs.map((run) => ({
        id: run.id,
        // GitHub may add the ref: `.github/workflows/main.yml@main`
        workflow: run.path.replace(/@.*$/, ''),
        event: run.event,
        headSha: run.head_sha,
        headBranch: run.head_branch,
        headRepository: run.head_repository?.full_name ?? null,
      }));
    },

    artifactsOf: async (runId) => {
      const at = `/runs/${String(runId)}/artifacts`;
      const artifacts = await list(at, {}, (body) => ArtifactsPage.parse(body).artifacts);
      return artifacts.map(({ id, name, expired, created_at }) => ({
        id,
        name,
        expired,
        createdAt: created_at,
      }));
    },

    download: async (artifactId, dir) => {
      const url = `${ACTIONS}/artifacts/${String(artifactId)}/zip`;
      const response = await get(url, DOWNLOAD_TIMEOUT_MS);
      const work = await mkdtemp(path.join(tmpdir(), 'rig-artifact-'));
      try {
        const zip = path.join(work, 'artifact.zip');
        await writeFile(zip, Buffer.from(await response.arrayBuffer()));
        await runCommand('unzip', ['-q', zip, '-d', path.resolve(dir)], {
          cwd: work,
          timeoutMs: UNZIP_TIMEOUT_MS,
        });
      } finally {
        await rm(work, { recursive: true, force: true });
      }
    },
  };
}
