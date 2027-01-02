import { notImplemented } from './not-implemented.js';
import type { NotificationSpec } from './notification-spec.js';

/**
 * What a notification shows after `update(patch)` (34-02-03 §5). A member that is `undefined` leaves
 * what was shown. A new `mode` drops the shown `progress` or `actions` it may not have.
 *
 * @param shown stays as it is
 * @param patch a `Partial<NotificationSpec>`, not checked yet
 * @throws when `patch` has a wrong member, or brings one that the mode after it may not have. The
 *   message names the call and the member: `update: title …`
 */
export function updateNotification(shown: NotificationSpec, patch: unknown): NotificationSpec {
  return notImplemented('updateNotification', shown, patch);
}
