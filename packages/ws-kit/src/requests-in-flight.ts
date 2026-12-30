import { millis, type Clock, type Millis } from '@kapsle/module-sdk';

import { settleWithin } from './settle-within.js';

/** 33 §2.1 */
export const DRAIN_DEADLINE_MS: Millis = millis(2000);

/** The requests not answered yet, and whether new ones are still taken. */
export class RequestsInFlight {
  private readonly running = new Set<Promise<void>>();
  private drained: Promise<void> | undefined;

  constructor(private readonly clock: Clock) {}

  /** A new request is to be refused. */
  get draining(): boolean {
    return this.drained !== undefined;
  }

  async track(request: Promise<void>): Promise<void> {
    this.running.add(request);
    try {
      await request;
    } finally {
      this.running.delete(request);
    }
  }

  /** Resolves when the tracked requests are answered, after 2 s for all together at the latest. */
  drain(): Promise<void> {
    return (this.drained ??= settleWithin(
      this.clock,
      DRAIN_DEADLINE_MS,
      Promise.allSettled(this.running),
    ));
  }
}
