import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { Artifact, KapsleGitHub, WorkflowRun } from './kapsle-github.ts';
import { checkReleaseFiles } from './release-files.ts';
import type { RigArchiveOptions } from './rig-archive.ts';
import { readSourceCommit, type SourceCommit } from './source-commit.ts';

/** What the workflow `main` uploads (basics/08 §3). */
const ARTIFACT = 'release-files';

export interface BuildJobOptions {
  /** The checkout of the commit to test, with its history and `origin/main`. */
  readonly repo: string;
  /** The archive to write. */
  readonly file: string;
}

export interface BuildJobDeps {
  readonly github: KapsleGitHub;
  /** `npm run pack:release` in `repo`: fills `<repo>/dist`. Rejects when the command fails. */
  readonly packRelease: (repo: string) => Promise<void>;
  /** `packRigArchive`. */
  readonly packArchive: (options: RigArchiveOptions) => Promise<void>;
}

/**
 * - `no-commit`: `readSourceCommit` refused
 * - `no-artifact`: the workflow `main` has none for this commit, or it is expired
 * - `files-refused`: `checkReleaseFiles` refused
 */
export type BuildJobFailure =
  | 'no-commit'
  | 'no-artifact'
  | 'github-failed'
  | 'build-failed'
  | 'files-refused'
  | 'archive-failed';

interface Failed {
  readonly ok: false;
  readonly kind: BuildJobFailure;
  /** For the log. For `no-artifact` it names the artifact and the commit. */
  readonly message: string;
}

export type BuildJobResult =
  | {
      readonly ok: true;
      readonly commit: SourceCommit;
      /** The checksum of the build (basics/08 §3). */
      readonly checksum: string;
    }
  | Failed;

/**
 * The job `build` of a rig run (test-rig/03 §3). For a commit on `main` it takes the newest
 * artifact `release-files` of the workflow `main` and builds none of the files; for a branch it
 * calls `packRelease` and does not ask GitHub. Without checked files it packs no archive.
 */
export async function runBuildJob(
  options: BuildJobOptions,
  deps: BuildJobDeps,
): Promise<BuildJobResult> {
  const source = await readSourceCommit(options.repo);
  if (!source.ok) return failed('no-commit', source.message);
  const { commit } = source;

  if (!commit.onMain) {
    const built = await attempt('build-failed', () => deps.packRelease(options.repo));
    if (!built.ok) return built;
    return packChecked(path.join(options.repo, 'dist'), commit, options, deps);
  }

  const dir = await mkdtemp(path.join(tmpdir(), 'rig-release-files-'));
  try {
    const fetched = await attempt('github-failed', () => fetchNewest(deps.github, commit.sha, dir));
    if (!fetched.ok) return fetched;
    if (!fetched.value) {
      return failed(
        'no-artifact',
        `the workflow main has no artifact ${ARTIFACT} for the commit ${commit.sha}: ` +
          'its run has not finished or has failed, or the artifact has expired',
      );
    }
    return await packChecked(dir, commit, options, deps);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

const failed = (kind: BuildJobFailure, message: string): Failed => ({ ok: false, kind, message });

/** Makes a rejection of one of the `deps` the failure `kind`. */
async function attempt<T>(
  kind: BuildJobFailure,
  action: () => Promise<T>,
): Promise<{ readonly ok: true; readonly value: T } | Failed> {
  try {
    return { ok: true, value: await action() };
  } catch (error) {
    return failed(kind, error instanceof Error ? error.message : String(error));
  }
}

/** Puts the newest release files of the commit into `dir`; `false` when there are none. */
async function fetchNewest(github: KapsleGitHub, sha: string, dir: string): Promise<boolean> {
  const found: Artifact[] = [];
  for (const run of (await github.runsOf(sha)).filter(isOfMain)) {
    const artifacts = await github.artifactsOf(run.id);
    found.push(...artifacts.filter(({ name, expired }) => name === ARTIFACT && !expired));
  }
  const [newest] = found.sort((a, b) => Date.parse(b.createdAt) - Date.parse(a.createdAt));
  if (newest === undefined) return false;
  await github.download(newest.id, dir);
  return true;
}

/** A pull request or a fork can have a workflow and an artifact of the same names. */
const isOfMain = (run: WorkflowRun): boolean =>
  run.workflow === '.github/workflows/main.yml' &&
  run.event === 'push' &&
  run.headBranch === 'main' &&
  run.headRepository === 'tomasKavan/kapsle';

async function packChecked(
  releaseFiles: string,
  commit: SourceCommit,
  { repo, file }: BuildJobOptions,
  { packArchive }: BuildJobDeps,
): Promise<BuildJobResult> {
  const checked = await checkReleaseFiles(releaseFiles);
  if (!checked.ok) return failed('files-refused', checked.problems.join('\n'));
  const packed = await attempt('archive-failed', () =>
    packArchive({ repo, releaseFiles, commit, file }),
  );
  return packed.ok ? { ok: true, commit, checksum: checked.checksum } : packed;
}
