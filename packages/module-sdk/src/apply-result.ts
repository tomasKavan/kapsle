import type { Issue } from '@kapsle/client';
import type { ReloadPlan } from './reload-plan.js';

/** The answer of an apply; `invalid` means nothing was written or touched (03 §2.4). */
export type ApplyResult =
  | { outcome: 'applied'; revision: number; plan: ReloadPlan }
  | { outcome: 'invalid'; issues: readonly Issue[] };
