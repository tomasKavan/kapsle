import type { DutName } from '@kapsle/rig';

/** What one DUT runs. */
export interface DutPlan {
  readonly dut: DutName;
  /** Names of test files, `rig01-install.test.ts`, in the order they run; the first is `rig01`. */
  readonly files: readonly string[];
}

export type RigPlanResult =
  | {
      readonly ok: true;
      /** MC.02 before MC.03; only a DUT that runs something. */
      readonly plan: readonly DutPlan[];
    }
  /** `message` holds the name that is refused. */
  | { readonly ok: false; readonly message: string };

export interface RigRequest {
  /**
   * `full`, `soak`, or files with commas between them: `rig05,rig06`. A file is named by its number
   * or by its whole name, `rig05-extensions`.
   */
  readonly suite: string;
  /** `MC.02` or `MC.03`; empty for both. */
  readonly dut: string;
  /** The names of all files in `tests/e2e/rig`, in any order; those that are no tests are ignored. */
  readonly files: readonly string[];
}

/**
 * Chooses the files of a run (test-rig/03 §2, the table of test-rig/02 §4). `rig01` is always the
 * first. A file that MC.03 does not have is left out there. Refused: an unknown file or DUT, an empty
 * suite, `soak` on MC.03, and tests without a `rig01`.
 */
export function planRigRun(request: RigRequest): RigPlanResult {
  throw new Error(`NotImplemented: planRigRun ${request.suite}`);
}
