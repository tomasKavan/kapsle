import type { InstanceKey } from './instance-key.js';

/** The progress of an apply or a reload (03 §3.2). */
export type ReloadProgress = {
  revision: number;
  /** `rejected`: the checks of 02 §7 failed, nothing was touched. */
  phase: 'prepare' | 'commit' | 'done' | 'rejected';
  /** Per instance in the plan; for `failed` see its `lastError`. */
  results: Record<InstanceKey, 'ok' | 'failed'>;
};
