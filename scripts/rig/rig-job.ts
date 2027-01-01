import type { DutEntry, DutName, DutSsh, Rig } from '@kapsle/rig';

import type { Hidden, RigResults } from './rig-results.ts';
import type { RigTests } from './rig-tests.ts';

export interface RigJobOptions {
  /** The unpacked archive (`rig-archive.ts`). */
  readonly root: string;
  /** The directory for `report`: `results.json` and the journals. Made when it is missing. */
  readonly outDir: string;
  /** As in `RigRequest`. */
  readonly suite: string;
  /** As in `RigRequest`. */
  readonly dut: string;
}

/** The rig of `rig.yaml`. */
export type OpenedRig =
  | {
      readonly ok: true;
      readonly rig: Pick<Rig, 'use' | 'selfCheck' | 'reset'>;
      readonly ssh: DutSsh;
      readonly duts: Readonly<Record<DutName, Pick<DutEntry, 'host'>>>;
    }
  /** One line for each problem of the file. */
  | { readonly ok: false; readonly problems: readonly string[] };

export interface RigJobDeps {
  /** Reads `rig.yaml`. Moves nothing. */
  readonly openRig: () => Promise<OpenedRig>;
  readonly tests: RigTests;
  /** What to hide of the host itself. */
  readonly readHost: () => Promise<Hidden>;
}

/**
 * - `files-refused`: `root` holds no `commit.json` or its release files do not match `SHA256SUMS`
 * - `suite-refused`: `planRigRun` refused
 * - `rig-file-refused`: `rig.yaml` is missing or wrong; `message` holds every problem
 */
export type RigJobRefusal = 'files-refused' | 'suite-refused' | 'rig-file-refused';

export type RigJobResult =
  /** The run ended, green or not, and `outDir` is written. */
  | { readonly ok: true; readonly results: RigResults }
  /** Nothing was moved and `outDir` is not written. */
  | { readonly ok: false; readonly kind: RigJobRefusal; readonly message: string };

/**
 * The job `rig` of a rig run (test-rig/03 §3):
 *
 *     reset → self-check → for each DUT: use, clean, tests, read → reset
 *
 * A failure of the rig, a DUT or a test is in the results and does not reject. The last reset runs
 * after every failure. A file that is red runs once more, except `soak`; when `rig01` stays red, the
 * other files of this DUT do not run. What a DUT knows is read before the next one is used, which
 * cuts its power. Rejects when `outDir` cannot be written, after the last reset.
 */
export function runRigJob(options: RigJobOptions, deps: RigJobDeps): Promise<RigJobResult> {
  return Promise.reject(
    new Error(`NotImplemented: runRigJob ${options.suite}, ${String(Object.keys(deps).length)}`),
  );
}
