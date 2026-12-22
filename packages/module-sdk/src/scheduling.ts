import type { Clock } from './clock.js';
import { deadlineAt, type Deadline } from './deadline.js';
import { millis, type Millis } from './millis.js';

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
 *
 * @throws RangeError when `intervalMs` is 0
 */
export function scheduleRepeating(
  clock: Clock,
  intervalMs: Millis,
  overrunPolicy: OverrunPolicy,
  task: (deadline: Deadline) => Promise<void>,
): RepeatingTask {
  if (intervalMs === 0) throw new RangeError('the interval of a schedule must be above 0');
  const start = clock.now();
  const stopped = new AbortController();
  let running = false;
  let followUp = false;

  const tickAfter = (time: number): number => {
    const tick = start + (Math.floor((time - start) / intervalMs) + 1) * intervalMs;
    // The division can round down to the tick before.
    return tick > time ? tick : tick + intervalMs;
  };

  const run = async (): Promise<void> => {
    running = true;
    await task(deadlineAt(tickAfter(clock.now())));
    running = false;
    if (followUp && !stopped.signal.aborted) {
      followUp = false;
      // Not awaited: a task that always overruns would build an endless promise chain.
      void run();
    }
  };

  const onTick = (): void => {
    if (stopped.signal.aborted) return;
    if (!running) void run();
    else if (overrunPolicy === 'coalesce') followUp = true;
    waitFor(tickAfter(clock.now()));
  };

  const waitFor = (tick: number): void => {
    const delay = millis(Math.max(0, tick - clock.now()));
    void clock.sleep(delay, stopped.signal).then(onTick, (error: unknown) => {
      // `stop()` rejects the sleep; anything else is a bug.
      if (!stopped.signal.aborted) throw error;
    });
  };

  waitFor(start + intervalMs);

  return {
    stop: () => {
      stopped.abort();
    },
  };
}
