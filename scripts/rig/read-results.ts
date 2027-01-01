import type { RigResults } from './rig-results.ts';

export type ReadResultsResult =
  | { readonly ok: true; readonly results: RigResults }
  /** `results.json` is missing, is no JSON or has another form. */
  | { readonly ok: false; readonly message: string };

/**
 * Reads and checks the `results.json` of a run. The path of a journal must be the one of its DUT,
 * `MC.02/journal.log`, so no other file is ever read for it.
 *
 * @param dir the archive of the job `rig`, unpacked
 */
export function readResults(dir: string): Promise<ReadResultsResult> {
  return Promise.reject(new Error(`NotImplemented: readResults of ${dir}`));
}
