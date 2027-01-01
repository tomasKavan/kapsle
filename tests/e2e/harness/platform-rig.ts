import type { DutSsh, HostIo, Name, Rig } from '@kapsle/rig';
import { afterAll, beforeAll } from 'vitest';

import type { Dut } from './dut.js';

/**
 * For `getRig()` at the start of a file: the other DUT shuts down in at most 60 s (test-rig/02 §2),
 * the wanted one boots in at most 3 minutes (`createRig`). The rest is reserve.
 */
const START_DEADLINE_MS = 6 * 60_000;

/** What a rig test works with (basics/03 §2.2). */
export interface RigBench {
  readonly rig: Rig;
  readonly dut: Dut;
  /** The address in `kapsle` of a name: `at('MC.02.RO.21')` (test-rig/02 §1.1). */
  readonly at: (name: Name) => string;
}

/** The rig of one test file. */
export interface RigPlatform {
  /**
   * The first call gives power to the DUT of the run only, then resets the rig; every later call
   * gives the same bench. Rejects before anything moves when the run names no DUT or an unknown one,
   * and when `rig.yaml` is missing or wrong; the error holds the path and every problem.
   */
  getRig(): Promise<RigBench>;
  /** Closes the connection to the DUT, if there is one. The rig stays as it is. */
  close(): Promise<void>;
}

/** What a `RigPlatform` is made of. The rig tests pass nothing. */
export interface RigPlatformDeps {
  /** The DUT of the run; by default what the project `e2e-rig` provides as `rigDut`. */
  readonly dut?: string;
  /** The path of `rig.yaml`; `/etc/kapsle-rig/rig.yaml` by default. */
  readonly rigFile?: string;
  /** The I/O of this host by default. */
  readonly io?: HostIo;
  /** The logins of `rig.yaml` by default. */
  readonly ssh?: DutSsh;
}

/** It reads nothing and moves nothing before the first `getRig()`. */
export function createRigPlatform(deps: RigPlatformDeps = {}): RigPlatform {
  return {
    getRig: () => Promise.reject(new Error('NotImplemented: getRig', { cause: deps })),
    close: () => Promise.reject(new Error('NotImplemented: close')),
  };
}

/** The platform of the rig tests. */
export const platform: RigPlatform = createRigPlatform();

/** Starts the file, or the suite it is called in, with the bench, and closes the platform after it. */
export function startOnRig(rigPlatform: RigPlatform): void {
  beforeAll(async () => {
    await rigPlatform.getRig();
  }, START_DEADLINE_MS);
  afterAll(() => rigPlatform.close());
}
