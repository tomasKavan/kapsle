import type { Placement } from './placement.js';
import type { WorkerHandle } from './worker-handle.js';

/** Starts a `Worker` or forks a process that runs the bootstrap (02 §8). */
export function createWorkerHandle(placement: Placement): WorkerHandle {
  throw new Error(`NotImplemented: createWorkerHandle(${placement})`);
}
