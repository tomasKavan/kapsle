import type { InstanceKey } from './instance-key.js';

/** What a reload does to each instance; unchanged instances are absent (03 §2.4). */
export type ReloadPlan = Record<InstanceKey, 'start' | 'stop' | 'change' | 'links'>;
