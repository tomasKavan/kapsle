import type { DriverId } from './driver-id.js';
import type { InstanceKey } from './instance-key.js';
import type { Placement } from './placement.js';

/** One instance in the `instances` reading of the `main` driver (03 §2.3). */
export type InstanceInfo = {
  key: InstanceKey;
  id: string;
  kind: 'driver' | 'api';
  type: string;
  /** `builtin`: an instance that is in no file (02 §5). */
  source: 'static' | 'dynamic' | 'builtin';
  placement: Placement;
  /** The runner's own state (02 §8). */
  state: 'not-started' | 'running' | 'stopping' | 'stopped' | 'failed';
  pid?: number;
  threadId?: number;
  /** The last state change. */
  since: Date;
  lastError?: string;
  /** Resolved, with `'*'` expanded. */
  links: readonly DriverId[];
};
