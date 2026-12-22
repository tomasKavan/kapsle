import { describe, expect, it } from 'vitest';

import type { Clock } from '../../clock.js';
import { millis, type Millis } from '../../millis.js';

/** One clock and the way to let its time pass. */
export interface ClockHarness {
  readonly clock: Clock;
  /** Lets `ms` pass. A real clock moves by itself, so it may resolve at once. */
  readonly elapse: (ms: Millis) => Promise<void>;
}

/**
 * What every `Clock` promises (07 §8.1).
 *
 * @param make a new harness for each case
 */
export function clockContract(make: () => ClockHarness): void {
  describe('[07 §8.1] clockContract', () => {
    it('[07 §8.1] now() never decreases', async () => {
      const { clock, elapse } = make();
      const first = clock.now();
      const second = clock.now();
      const slept = clock.sleep(millis(2));
      await elapse(millis(2));
      await slept;

      expect(second).toBeGreaterThanOrEqual(first);
      expect(clock.now()).toBeGreaterThanOrEqual(second);
    });

    it('[07 §8.1] sleep(ms) settles with now() >= start + ms', async () => {
      const { clock, elapse } = make();
      const start = clock.now();
      const slept = clock.sleep(millis(5));
      await elapse(millis(5));
      await slept;

      expect(clock.now()).toBeGreaterThanOrEqual(start + 5);
    });

    it('[07 §8.1] two sleeps fire in the order of their due time', async () => {
      const { clock, elapse } = make();
      const fired: string[] = [];
      const later = clock.sleep(millis(6)).then(() => fired.push('later'));
      const sooner = clock.sleep(millis(2)).then(() => fired.push('sooner'));
      await elapse(millis(6));
      await Promise.all([later, sooner]);

      expect(fired).toEqual(['sooner', 'later']);
    });

    it('[07 §8.1] a sleep aborted before it is due rejects with the reason and never fires', async () => {
      const { clock, elapse } = make();
      const controller = new AbortController();
      const reason = new Error('stop');
      let fired = false;
      const aborted = clock.sleep(millis(2), controller.signal).then(() => {
        fired = true;
      });
      controller.abort(reason);
      await expect(aborted).rejects.toBe(reason);

      // Wait past the due time of the aborted sleep.
      const after = clock.sleep(millis(5));
      await elapse(millis(5));
      await after;
      expect(fired).toBe(false);
    });

    it('[07 §8.1] an already-aborted signal rejects at once', async () => {
      const { clock } = make();
      const reason = new Error('stop');

      // No time passes: a fake that waits for `elapse` would hang here.
      await expect(clock.sleep(millis(1000), AbortSignal.abort(reason))).rejects.toBe(reason);
    });
  });
}
