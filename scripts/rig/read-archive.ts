import { readdir, readFile } from 'node:fs/promises';
import path from 'node:path';

import { z } from 'zod';

import { messageOf } from './message-of.ts';
import { checkReleaseFiles } from './release-files.ts';
import type { SourceCommit } from './source-commit.ts';

const Commit = z.object({ sha: z.string().regex(/^[0-9a-f]{40}$/), onMain: z.boolean() });

export type ReadArchiveResult =
  | {
      readonly ok: true;
      readonly commit: SourceCommit;
      /** The checksum of the build (basics/08 §3). */
      readonly checksum: string;
      /** The names of all files in `tests/e2e/rig`. */
      readonly testFiles: readonly string[];
    }
  | { readonly ok: false; readonly message: string };

/**
 * Reads what a run needs to know of the archive, and checks its release files.
 *
 * @param root the unpacked archive (`rig-archive.ts`)
 */
export async function readArchive(root: string): Promise<ReadArchiveResult> {
  let commit: SourceCommit;
  try {
    commit = Commit.parse(JSON.parse(await readFile(path.join(root, 'commit.json'), 'utf8')));
  } catch (error) {
    return { ok: false, message: `commit.json cannot be read: ${messageOf(error)}` };
  }
  try {
    const release = await checkReleaseFiles(path.join(root, 'release'));
    if (!release.ok) return { ok: false, message: release.problems.join('\n') };
    const testFiles = await readdir(path.join(root, 'tests/e2e/rig'));
    return { ok: true, commit, checksum: release.checksum, testFiles };
  } catch (error) {
    return { ok: false, message: messageOf(error) };
  }
}
