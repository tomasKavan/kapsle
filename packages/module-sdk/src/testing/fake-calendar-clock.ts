import type { CalendarClock } from '../calendar-clock.js';
import type { FakeClock } from './fake-clock.js';

/** A `CalendarClock` a test sets by hand. */
export class FakeCalendarClock implements CalendarClock {
  private readonly follows: FakeClock | undefined;
  private setTo = 0;
  private setAt = 0;

  /** With `follows`, advancing that clock moves this one too. */
  constructor(start: Date | string, follows?: FakeClock) {
    this.follows = follows;
    this.set(start);
  }

  now(): Date {
    return new Date(this.setTo + this.followed() - this.setAt);
  }

  /** Steps the wall clock, as NTP does. The monotonic clock does not move. */
  set(date: Date | string): void {
    this.setTo = new Date(date).getTime();
    this.setAt = this.followed();
  }

  private followed(): number {
    return this.follows?.now() ?? 0;
  }
}
