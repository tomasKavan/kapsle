import type { Brand } from './brand.js';
import type { Clock } from './clock.js';
import type { Millis } from './millis.js';
import { NotImplemented } from './not-implemented.js';

/**
 * An absolute point on one `Clock`'s scale (07 §6.1). It never crosses a process: send
 * `remaining()` and rebuild it with `deadlineFrom()` on the other side (07 §6.3).
 */
export type Deadline = Brand<Millis, 'Deadline'>;

/** The deadline `budgetMs` from now. */
export function deadlineFrom(clock: Clock, budgetMs: Millis): Deadline {
  throw new NotImplemented(clock, budgetMs);
}

/** Time left until `deadline`, 0 when it has passed. */
export function remaining(clock: Clock, deadline: Deadline): Millis {
  throw new NotImplemented(clock, deadline);
}

/** A signal that aborts when `deadline` is reached on `clock`. */
export function signalFor(clock: Clock, deadline: Deadline): AbortSignal {
  throw new NotImplemented(clock, deadline);
}
