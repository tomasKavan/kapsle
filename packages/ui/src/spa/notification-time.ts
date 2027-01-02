import type { LanguageTag } from '@kapsle/client';

import { notImplemented } from './not-implemented.js';
import type { Moment } from './page-clocks.js';

/**
 * When a notification was raised, in the time zone of the browser: `now` below 1 min, `11:40` today,
 * `Yesterday 11:40`, and before that `27 Nov 11:40` (34-02-01 §8). The minute is measured on the
 * monotonic clock, so a step of the wall clock does not change it.
 *
 * @param languages the preferred one first
 */
export function notificationTime(
  raised: Moment,
  now: Moment,
  languages: readonly LanguageTag[],
): string {
  return notImplemented('notificationTime', raised, now, languages);
}
