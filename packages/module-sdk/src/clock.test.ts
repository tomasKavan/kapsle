import { describe, expect, it, vi } from 'vitest';

import { millis } from './millis.js';
import { SystemClock } from './system-clock.js';
import { clockContract } from './testing/contract/clock-contract.js';
import { FakeClock } from './testing/fake-clock.js';

describe('[07 §8.1] FakeClock', () => {
  clockContract(() => {
    const clock = new FakeClock();
    return { clock, elapse: (ms) => clock.advance(ms) };
  });
});

// Really waits a few milliseconds: the one test allowed to (07 §8.1).
describe('[07 §8.1] SystemClock', () => {
  clockContract(() => ({ clock: new SystemClock(), elapse: () => Promise.resolve() }));
});

describe('[07 §8.1] SystemClock with a timer that fires early', () => {
  it('[07 §8.1] sleep waits until due', async () => {
    // `process.hrtime` and `setTimeout` are what 07 §4.1 says SystemClock wraps.
    let nowNs = 0n;
    const hrtime = vi.spyOn(process.hrtime, 'bigint').mockImplementation(() => nowNs);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    try {
      let settled = false;
      const slept = new SystemClock().sleep(millis(10)).then(() => {
        settled = true;
      });

      // The timer fires after 10 ms, but the clock has moved only 9 ms.
      nowNs = 9_000_000n;
      await vi.advanceTimersByTimeAsync(10);
      expect(settled).toBe(false);

      nowNs = 10_000_000n;
      await vi.advanceTimersByTimeAsync(1);
      expect(settled).toBe(true);
      await slept;
    } finally {
      vi.useRealTimers();
      hrtime.mockRestore();
    }
  });
});
