import type { Millis } from './millis.js';

/**
 * Monotonic time (07 §4.1). Every duration, staleness check and wait uses it. Each process has its
 * own scale, so a `now()` value means nothing in another process.
 */
export interface Clock {
  /** Never wall-clock, never affected by an NTP step. */
  now(): Millis;
  /** Settles once `ms` have passed on this clock; rejects with `signal.reason` if aborted first. */
  sleep(ms: Millis, signal?: AbortSignal): Promise<void>;
}
