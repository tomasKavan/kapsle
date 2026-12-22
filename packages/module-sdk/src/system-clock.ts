import type { Clock } from './clock.js';
import { millis, type Millis } from './millis.js';

// The longest delay `setTimeout` takes (Node docs, timers); a longer one fires after 1 ms.
const MAX_TIMER_MS = 2 ** 31 - 1;

/** The `Clock` of a running instance: `process.hrtime` and `setTimeout`. */
export class SystemClock implements Clock {
  now(): Millis {
    return millis(Number(process.hrtime.bigint()) / 1e6);
  }

  sleep(ms: Millis, signal?: AbortSignal): Promise<void> {
    return new Promise((resolve, reject) => {
      // Thrown in the executor, `signal.reason` becomes the rejection, whatever its type.
      signal?.throwIfAborted();
      const due = this.now() + ms;
      let timer: NodeJS.Timeout;
      const abort = (): void => {
        clearTimeout(timer);
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors -- 07 §4.1: the reason as given
        reject(signal?.reason);
      };
      const arm = (delay: number): void => {
        timer = setTimeout(wake, Math.min(Math.ceil(delay), MAX_TIMER_MS));
      };
      // A timer may fire slightly early, and a long sleep takes several of them.
      const wake = (): void => {
        const left = due - this.now();
        if (left > 0) {
          arm(left);
          return;
        }
        signal?.removeEventListener('abort', abort);
        resolve();
      };
      signal?.addEventListener('abort', abort, { once: true });
      arm(ms);
    });
  }
}
