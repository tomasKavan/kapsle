import { messageOf } from './message-of.ts';
import type { ReportGitHub } from './report-github.ts';

/** The context of the commit status of a run (basics/08 §3). */
export const STATUS_CONTEXT = 'rig';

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
export async function findLastGreen(sha: string, github: ReportGitHub): Promise<LastGreen> {
  try {
    for await (const older of github.commitsBefore(sha)) {
      const state = await github.stateOf(older, STATUS_CONTEXT);
      if (state === 'success') return { kind: 'commit', sha: older };
    }
    return { kind: 'none' };
  } catch (error) {
    return { kind: 'unknown', message: `last green commit: ${messageOf(error)}` };
  }
}
