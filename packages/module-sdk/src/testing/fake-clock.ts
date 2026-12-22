import type { Clock } from '../clock.js';
import { millis, type Millis } from '../millis.js';
import { NotImplemented } from '../not-implemented.js';

/** A `Clock` whose time moves only on `advance` (07 §8.1). */
export class FakeClock implements Clock {
  constructor(startMs: Millis = millis(0)) {
    throw new NotImplemented(startMs);
  }

  now(): Millis {
    throw new NotImplemented();
  }

  /** Sleeps due at the same instant fire in the order they were made. */
  sleep(ms: Millis, signal?: AbortSignal): Promise<void> {
    throw new NotImplemented(ms, signal);
  }

  /** Fires each sleep that falls due, in order, then lets what it woke settle. */
  advance(ms: Millis): Promise<void> {
    throw new NotImplemented(ms);
  }

  /** Sleeps neither fired nor aborted. */
  get pending(): number {
    throw new NotImplemented();
  }
}
