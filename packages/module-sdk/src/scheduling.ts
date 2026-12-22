import type { Clock } from './clock.js';
import type { Deadline } from './deadline.js';
import type { Millis } from './millis.js';
import { NotImplemented } from './not-implemented.js';

/**
 * What happens to a tick that falls while a run is in flight. The run is left to finish either way.
 * `skip`: the tick is not run. `coalesce`: exactly one run follows, however many ticks were missed.
 */
export type OverrunPolicy = 'skip' | 'coalesce';

/** A running schedule. */
export interface RepeatingTask {
  /** Leaves nothing pending on the clock. Call it from the runner's drain/stop. */
  stop(): void;
}

/**
 * Runs `task` at `start + n * intervalMs` (07 §5.2). The `deadline` of a run is the first tick after
 * the run starts. A rejected `task` is a bug and is not caught.
 */
export function scheduleRepeating(
  clock: Clock,
  intervalMs: Millis,
  overrunPolicy: OverrunPolicy,
  task: (deadline: Deadline) => Promise<void>,
): RepeatingTask {
  throw new NotImplemented(clock, intervalMs, overrunPolicy, task);
}
