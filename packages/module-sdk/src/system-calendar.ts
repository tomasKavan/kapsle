import type { CalendarClock } from '@kapsle/module-sdk';

/** The calendar of an api that gives none. */
export const systemCalendar: CalendarClock = {
  // eslint-disable-next-line no-restricted-syntax -- 07 §4.1.1: this is the system `CalendarClock`
  now: () => new Date(),
};
