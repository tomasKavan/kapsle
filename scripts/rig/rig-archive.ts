import type { SourceCommit } from './source-commit.ts';

export interface RigArchiveOptions {
  /** The checkout the tests are taken from. It is only read, and needs no `.git`. */
  readonly repo: string;
  /** The directory with the checked release files. */
  readonly releaseFiles: string;
  readonly commit: SourceCommit;
  /** The `.tar.gz` to write; its directory exists. */
  readonly file: string;
}

/**
 * Packs what the host needs for a run (test-rig/03 §3). Unpacked, with no directory around it:
 *
 *     commit.json      a `SourceCommit`
 *     release/         the release files with SHA256SUMS, unchanged
 *     node_modules/    vitest and what the tests import, for linux arm64 with glibc
 *     tests/e2e/rig/   every file of it; beside it the other files of the checkout the tests need
 *
 * The host starts the tests there, with no npm and no build:
 *
 *     node node_modules/vitest/vitest.mjs run --project e2e-rig
 *
 * npm fetches `node_modules` in a directory of its own, for arm64 whatever the builder is.
 */
export function packRigArchive(options: RigArchiveOptions): Promise<void> {
  return Promise.reject(new Error(`NotImplemented: packRigArchive(${options.file})`));
}
