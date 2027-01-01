import type { ReportGitHub } from './report-github.ts';

export type LastGreen =
  | { readonly kind: 'commit'; readonly sha: string }
  /** No older commit has a green `rig`. */
  | { readonly kind: 'none' }
  /** GitHub did not say it. */
  | { readonly kind: 'unknown'; readonly message: string };

/**
 * Finds the nearest commit before `sha` whose status `rig` is `success` (test-rig/03 §6). Does not
 * reject: a Bug without it is better than none.
 */
export function findLastGreen(sha: string, github: ReportGitHub): Promise<LastGreen> {
  return Promise.reject(
    new Error(`NotImplemented: findLastGreen of ${sha} with ${typeof github.stateOf}`),
  );
}
