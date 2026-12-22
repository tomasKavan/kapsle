/**
 * The wall clock (07 §4.1.1), for what a person reads or a calendar decides. It may step with NTP:
 * never use it for durations, ages or staleness.
 */
export interface CalendarClock {
  now(): Date;
}
