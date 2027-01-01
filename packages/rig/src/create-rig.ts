import type { DutSsh } from './dut-ssh.js';
import type { HostIo } from './host-io.js';
import type { RigFile } from './rig-file.js';
import type { Rig } from './rig.js';

/** What a rig is made of. */
export interface RigDeps {
  readonly io: HostIo;
  readonly ssh: DutSsh;
  /** How long `use()` waits for the SSH of the wanted DUT; 3 minutes by default. */
  readonly bootDeadlineMs?: number;
}

/** Makes the rig of a `rig.yaml`. It moves nothing before the first call, and waits with `setTimeout`. */
export function createRig(file: RigFile, deps: RigDeps): Rig {
  throw new Error(
    `NotImplemented: createRig, ${String(file.wires.length)} wires, ${String(deps.bootDeadlineMs)} ms`,
  );
}
