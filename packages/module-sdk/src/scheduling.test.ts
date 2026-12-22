import { describe, expect, it } from 'vitest';

import type { Clock } from './clock.js';
import type { Deadline } from './deadline.js';
import { millis } from './millis.js';
import { scheduleRepeating, type OverrunPolicy } from './scheduling.js';
import { FakeClock } from './testing/fake-clock.js';

/**
 * A schedule with a 1000 ms interval. The n-th run takes `durations[n]` ms of the clock, or no time
 * when not listed.
 */
function schedule(policy: OverrunPolicy, durations: readonly number[] = [], startMs = 0) {
  const clock = new FakeClock(millis(startMs));
  const starts: number[] = [];
  const deadlines: Deadline[] = [];
  const task = scheduleRepeating(clock, millis(1000), policy, async (deadline) => {
    const duration = durations[starts.length];
    starts.push(clock.now());
    deadlines.push(deadline);
    if (duration !== undefined) await clock.sleep(millis(duration));
  });
  return { clock, task, starts, deadlines };
}

/** A schedule whose runs last until the test releases them, so they hold nothing on the clock. */
function heldSchedule(policy: OverrunPolicy) {
  const clock = new FakeClock();
  const run = { count: 0, release: (): void => undefined };
  const task = scheduleRepeating(clock, millis(1000), policy, () => {
    run.count += 1;
    return new Promise<void>((resolve) => {
      run.release = resolve;
    });
  });
  return { clock, task, run };
}

describe('[07 §8] scheduleRepeating', () => {
  it('[07 §8] ticks fall at start + n * intervalMs', async () => {
    const { clock, task, starts } = schedule('skip', [], 500);

    await clock.advance(millis(999));
    expect(starts).toEqual([]);
    await clock.advance(millis(1));
    expect(starts).toEqual([1500]);
    await clock.advance(millis(2000));
    expect(starts).toEqual([1500, 2500, 3500]);
    task.stop();
  });

  it('[07 §8] ticks do not drift when runs take time', async () => {
    const { clock, task, starts } = schedule('skip', [300, 700, 999, 10]);

    await clock.advance(millis(4000));

    expect(starts).toEqual([1000, 2000, 3000, 4000]);
    task.stop();
  });

  it('[07 §8] ticks stay at start + n * intervalMs with a fractional interval', async () => {
    const clock = new FakeClock();
    const starts: number[] = [];
    const task = scheduleRepeating(clock, millis(100.1), 'skip', () => {
      starts.push(clock.now());
      return Promise.resolve();
    });

    await clock.advance(millis(1002));

    expect(starts).toHaveLength(10);
    starts.forEach((start, i) => {
      expect(start).toBeCloseTo((i + 1) * 100.1, 6);
    });
    task.stop();
  });

  it('[07 §8] stop() at the instant a tick is due starts no run', async () => {
    const clock = new FakeClock();
    let runs = 0;
    // Made before the schedule, so it wakes first among the sleeps due at 1000.
    const stopped = clock.sleep(millis(1000)).then(() => {
      task.stop();
    });
    const task = scheduleRepeating(clock, millis(1000), 'skip', () => {
      runs += 1;
      return Promise.resolve();
    });

    await clock.advance(millis(1000));
    await stopped;

    expect(runs).toBe(0);
    expect(clock.pending).toBe(0);
  });

  it('[07 §8] stop() after a tick has woken, before it is handled, starts no run', async () => {
    let now = millis(0);
    let sleeps = 0;
    let wake = (): void => undefined;
    // Only a clock woken by hand can put stop() between the wake-up and its handling.
    const clock: Clock = {
      now: () => now,
      sleep: () => {
        sleeps += 1;
        return new Promise<void>((resolve) => {
          wake = resolve;
        });
      },
    };
    let runs = 0;
    const task = scheduleRepeating(clock, millis(1000), 'skip', () => {
      runs += 1;
      return Promise.resolve();
    });

    now = millis(1000);
    wake();
    task.stop();
    await Promise.resolve();

    expect(runs).toBe(0);
    expect(sleeps).toBe(1);
  });

  it('[07 §8] an interval of 0 is rejected', () => {
    const clock = new FakeClock();
    const start = () => scheduleRepeating(clock, millis(0), 'skip', () => Promise.resolve());

    expect(start).toThrow(RangeError);
    expect(clock.pending).toBe(0);
  });

  it("[07 §8] an overrunning run with 'skip' loses that tick", async () => {
    // The first run lasts from 1000 to 2500.
    const { clock, task, starts } = schedule('skip', [1500]);

    await clock.advance(millis(4000));

    expect(starts).toEqual([1000, 3000, 4000]);
    task.stop();
  });

  it("[07 §8] an overrunning run with 'coalesce' is followed by exactly one run", async () => {
    const { clock, task, starts } = schedule('coalesce', [1500]);

    await clock.advance(millis(4000));

    expect(starts).toEqual([1000, 2500, 3000, 4000]);
    task.stop();
  });

  it("[07 §8] 'coalesce' folds several missed ticks into one run", async () => {
    // The first run lasts from 1000 to 4500 and misses 2000, 3000 and 4000.
    const { clock, task, starts } = schedule('coalesce', [3500]);

    await clock.advance(millis(6000));

    expect(starts).toEqual([1000, 4500, 5000, 6000]);
    task.stop();
  });

  it("[07 §8] a run's deadline is the first tick after its start", async () => {
    const { clock, task, deadlines } = schedule('skip');

    await clock.advance(millis(3000));

    expect(deadlines).toEqual([2000, 3000, 4000]);
    task.stop();
  });

  it("[07 §8] a 'coalesce' follow-up run has the first tick after its own start", async () => {
    // The first run lasts from 1000 to 3500.
    const { clock, task, starts, deadlines } = schedule('coalesce', [2500]);

    await clock.advance(millis(3500));

    expect(starts).toEqual([1000, 3500]);
    expect(deadlines).toEqual([2000, 4000]);
    task.stop();
  });

  it.each<OverrunPolicy>(['skip', 'coalesce'])(
    "[07 §8] stop() between runs leaves nothing pending ('%s')",
    async (policy) => {
      const { clock, task, starts } = schedule(policy);
      await clock.advance(millis(1500));

      task.stop();

      expect(clock.pending).toBe(0);
      await clock.advance(millis(5000));
      expect(starts).toEqual([1000]);
      expect(clock.pending).toBe(0);
    },
  );

  it.each<OverrunPolicy>(['skip', 'coalesce'])(
    "[07 §8] stop() during a run leaves nothing pending and no follow-up ('%s')",
    async (policy) => {
      const { clock, task, run } = heldSchedule(policy);
      // The run starts at 1000 and misses the tick at 2000.
      await clock.advance(millis(2500));
      expect(run.count).toBe(1);

      task.stop();
      expect(clock.pending).toBe(0);

      run.release();
      await clock.advance(millis(5000));
      expect(run.count).toBe(1);
      expect(clock.pending).toBe(0);
    },
  );
});
