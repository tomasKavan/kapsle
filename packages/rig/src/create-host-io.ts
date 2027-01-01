import type { HostIo } from './host-io.js';
import type { HostSystem } from './host-system.js';
import { nodeHostSystem } from './node-host-system.js';

/** What a `HostIo` is made of. */
export interface HostIoDeps {
  /** Only for tests; the real system by default. */
  readonly system?: HostSystem;
}

/**
 * The I/O of the Unipi 1.1 and both EMO-R8 over the drivers of the kernel (test-rig/02 §2). It
 * moves nothing before the first call, and waits with `setTimeout`. A call that fails rejects with
 * an error that names the part, e.g. `MC.01.RO.03`.
 */
export function createHostIo(deps: HostIoDeps = {}): HostIo {
  const system = deps.system ?? nodeHostSystem();
  throw new Error(`NotImplemented: createHostIo over ${typeof system}`);
}
