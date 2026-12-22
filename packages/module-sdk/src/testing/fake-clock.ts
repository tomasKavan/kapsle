import { setImmediate } from 'node:timers/promises';

import type { Clock } from '../clock.js';
import { millis, type Millis } from '../millis.js';

interface Sleeper {
  readonly due: number;
  readonly wake: () => void;
}

/** A `Clock` whose time moves only on `advance` (07 §8.1). */
export class FakeClock implements Clock {
  private time: Millis;
  // A Set keeps the order the sleeps were made in.
  private readonly sleepers = new Set<Sleeper>();

  constructor(startMs: Millis = millis(0)) {
    this.time = startMs;
  }

  now(): Millis {
    return this.time;
  }

  /** Sleeps due at the same instant fire in the order they were made. */
  sleep(ms: Millis, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      // Thrown in the executor, `signal.reason` becomes the rejection, whatever its type.
      signal?.throwIfAborted();
      const abort = (): void => {
        this.sleepers.delete(sleeper);
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- 07 §4.1: the reason as given
        reject(signal?.reason);
      };
      const sleeper: Sleeper = {
        due: this.time + ms,
        wake: () => {
          signal?.removeEventListener('abort', abort);
          resolve();
        },
      };
      this.sleepers.add(sleeper);
      signal?.addEventListener('abort', abort, { once: true });
    });
  }

  /** Fires each sleep that falls due, in order, then lets what it woke settle. */
  async advance(ms: Millis): Promise<void> {
    const target = millis(this.time + ms);
    await settle();
    for (let next = this.nextDue(target); next !== undefined; next = this.nextDue(target)) {
      this.sleepers.delete(next);
      this.time = millis(Math.max(this.time, next.due));
      next.wake();
      await settle();
    }
    this.time = millis(Math.max(this.time, target));
  }

  /** Sleeps neither fired nor aborted. */
  get pending(): number {
    return this.sleepers.size;
  }

  private nextDue(until: number): Sleeper | undefined {
    let next: Sleeper | undefined;
    for (const sleeper of this.sleepers) {
      if (sleeper.due <= until && (next === undefined || sleeper.due < next.due)) next = sleeper;
    }
    return next;
  }
}

/** One turn of the event loop, after which the whole microtask queue has run. No time is waited. */
async function settle(): Promise<void> {
  // From `node:timers/promises`, so a test that fakes the global timers does not stop it.
  await setImmediate();
}
