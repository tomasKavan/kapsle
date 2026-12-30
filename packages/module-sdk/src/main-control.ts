import type { Issue } from '@kapsle/client';
import type { ApplyResult } from './apply-result.js';
import type { ControlSnapshot } from './control-snapshot.js';
import type { DynamicFile } from './dynamic-file.js';
import type { InstanceKey } from './instance-key.js';
import type { ReloadPlan } from './reload-plan.js';

/**
 * The channel between `main` and the `main` driver (03 §2.2). It is never an envelope, and nobody
 * else gets it.
 */
export interface MainControl {
  /** The state on start; later ones come through `onChange`. */
  snapshot(): ControlSnapshot;
  onChange(cb: (s: ControlSnapshot) => void): void;
  /** The checks of 02 §7 steps 3–5; nothing is touched. */
  validate(candidate: DynamicFile): Promise<{ issues: Issue[]; plan: ReloadPlan }>;
  /** Answers before the reload runs (03 §3.1). */
  apply(candidate: DynamicFile, baseRevision: number): Promise<ApplyResult>;
  restart(key: InstanceKey): Promise<void>;
  /** The same as `systemctl reload`. */
  reload(): Promise<void>;
  /** Stops every instance and exits (04 §9.4). */
  restartDaemon(): Promise<void>;
}
