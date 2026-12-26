import type { Control } from '@kapsle/client';
import { millis, type Clock } from '@kapsle/module-sdk';

interface Waiting {
  readonly type: string;
  readonly resolve: (msg: Control) => void;
  readonly reject: (error: Error) => void;
  readonly timer: AbortController;
}

/** The `Session.receive` calls of one connection that still wait for their message (33 §7). */
export class PendingReceives {
  private readonly waiting = new Set<Waiting>();

  constructor(private readonly clock: Clock) {}

  add(type: string, timeoutMs: number): Promise<Control> {
    const received = new Promise<Control>((resolve, reject) => {
      const entry: Waiting = { type, resolve, reject, timer: new AbortController() };
      this.clock.sleep(millis(timeoutMs), entry.timer.signal).then(
        () => {
          this.waiting.delete(entry);
          reject(new Error(`no '${type}' message in ${String(timeoutMs)} ms`));
        },
        // aborted: the call is already settled
        () => undefined,
      );
      this.waiting.add(entry);
    });
    // an extension may leave the promise behind; its rejection must not end the process
    received.catch(() => undefined);
    return received;
  }

  /** Hands `msg` to the oldest call waiting for its type; `false` when none does. */
  take(msg: Control): boolean {
    for (const entry of this.waiting) {
      if (entry.type !== msg.type) continue;
      this.waiting.delete(entry);
      entry.timer.abort();
      entry.resolve(msg);
      return true;
    }
    return false;
  }

  rejectAll(reason: Error): void {
    for (const entry of this.waiting) {
      entry.timer.abort();
      entry.reject(reason);
    }
    this.waiting.clear();
  }
}
