import type { DutName } from '@kapsle/rig';

import type { FileAttempt } from './rig-results.ts';

/** Starts the rig tests. */
export interface RigTests {
  /**
   * Runs one file once. A test that fails, no end before the deadline and no readable result are all
   * an attempt that is not green. Rejects only when vitest cannot be started at all.
   *
   * @param file `rig05-extensions.test.ts`
   */
  run(dut: DutName, file: string, deadlineMs: number): Promise<FileAttempt>;
}

/**
 * The real one. Each call is one process, started by this `node` in `root` with `KAPSLE_RIG_DUT`:
 *
 *     node node_modules/vitest/vitest.mjs run --project e2e-rig … <file>
 *
 * It gets no token of the environment (`run-command.ts`). At the deadline it is stopped with its
 * workers, since they would go on moving the rig. A run that did not execute `file` is not green.
 *
 * @param root the unpacked archive (`rig-archive.ts`)
 */
export function createRigTests(root: string): RigTests {
  return {
    run: (dut, file) =>
      Promise.reject(new Error(`NotImplemented: vitest in ${root} for ${dut}, ${file}`)),
  };
}
