import type { KapsleGitHub } from './kapsle-github.ts';
import type { RigArchiveOptions } from './rig-archive.ts';
import type { SourceCommit } from './source-commit.ts';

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

export type BuildJobResult =
  | {
      readonly ok: true;
      readonly commit: SourceCommit;
      /** The checksum of the build (basics/08 §3). */
      readonly checksum: string;
    }
  | {
      readonly ok: false;
      readonly kind: BuildJobFailure;
      /** For the log. For `no-artifact` it names the artifact and the commit. */
      readonly message: string;
    };

/**
 * The job `build` of a rig run (test-rig/03 §3). For a commit on `main` it takes the newest
 * artifact `release-files` of the workflow `main` and builds none of the files; for a branch it
 * calls `packRelease` and does not ask GitHub. Without checked files it packs no archive.
 */
export function runBuildJob(options: BuildJobOptions, deps: BuildJobDeps): Promise<BuildJobResult> {
  const given = Object.keys({ ...options, ...deps }).join(', ');
  return Promise.reject(new Error(`NotImplemented: runBuildJob(${given})`));
}
