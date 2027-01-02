import type { CalendarClock, Clock, Millis } from '@kapsle/module-sdk';

/** The time of the page: one clock for waits and ages, one for what the user reads (07 §4.1). */
export interface PageClocks {
  readonly clock: Clock;
  readonly calendar: CalendarClock;
}

/** One instant on both clocks. */
export interface Moment {
  /** On `clock`: only good for the time between two moments. */
  readonly at: Millis;
  readonly date: Date;
}

export function momentOf({ clock, calendar }: PageClocks): Moment {
  return { at: clock.now(), date: calendar.now() };
}
