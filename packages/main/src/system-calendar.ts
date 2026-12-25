import type { CalendarClock } from '@kapsle/module-sdk';

/** The wall clock of the system. */
export const systemCalendar: CalendarClock = {
  // eslint-disable-next-line no-restricted-syntax -- 07 §4.1.1: this is the system `CalendarClock`
  now: () => new Date(),
};
