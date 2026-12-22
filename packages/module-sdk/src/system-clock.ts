import type { Clock } from './clock.js';
import type { Millis } from './millis.js';
import { NotImplemented } from './not-implemented.js';

/** The `Clock` of a running instance: `process.hrtime` and `setTimeout`. */
export class SystemClock implements Clock {
  now(): Millis {
    throw new NotImplemented();
  }

  sleep(ms: Millis, signal?: AbortSignal): Promise<void> {
    throw new NotImplemented(ms, signal);
  }
}
