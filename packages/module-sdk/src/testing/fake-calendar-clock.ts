import type { CalendarClock } from '../calendar-clock.js';
import { NotImplemented } from '../not-implemented.js';
import type { FakeClock } from './fake-clock.js';

/** A `CalendarClock` a test sets by hand. */
export class FakeCalendarClock implements CalendarClock {
  /** With `follows`, advancing that clock moves this one too. */
  constructor(start: Date | string, follows?: FakeClock) {
    throw new NotImplemented(start, follows);
  }

  now(): Date {
    throw new NotImplemented();
  }

  /** Steps the wall clock, as NTP does. The monotonic clock does not move. */
  set(date: Date | string): void {
    throw new NotImplemented(date);
  }
}
