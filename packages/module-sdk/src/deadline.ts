import type { Brand } from './brand.js';
import type { Clock } from './clock.js';
import { millis, type Millis } from './millis.js';

/**
 * An absolute point on one `Clock`'s scale (07 §6.1). It never crosses a process: send
 * `remaining()` and rebuild it with `deadlineFrom()` on the other side (07 §6.3).
 */
export type Deadline = Brand<Millis, 'Deadline'>;

function isDeadline(value: number): value is Deadline {
  return Number.isFinite(value) && value >= 0;
}

/**
 * The deadline at the point `at` of a clock's scale. Not exported by the package.
 *
 * @throws RangeError when `at` is negative or not finite
 */
export function deadlineAt(at: number): Deadline {
  if (!isDeadline(at)) throw new RangeError(`not a point on a clock: ${String(at)}`);
  return at;
}

/** The deadline `budgetMs` from now. */
export function deadlineFrom(clock: Clock, budgetMs: Millis): Deadline {
  return deadlineAt(clock.now() + budgetMs);
}

/** Time left until `deadline`, 0 when it has passed. */
export function remaining(clock: Clock, deadline: Deadline): Millis {
  return millis(Math.max(0, deadline - clock.now()));
}

/** A signal that aborts when `deadline` is reached on `clock`. */
export function signalFor(clock: Clock, deadline: Deadline): AbortSignal {
  const controller = new AbortController();
  const abort = (): void => {
    controller.abort(new DOMException('deadline reached', 'TimeoutError'));
  };
  const left = remaining(clock, deadline);
  if (left === 0) abort();
  else void clock.sleep(left).then(abort);
  return controller.signal;
}
