import { patchShape } from './argument-shapes.js';
import { checkArgument } from './check-argument.js';
import type { NotificationSpec } from './notification-spec.js';

type Patch = { readonly [Member in keyof NotificationSpec]?: NotificationSpec[Member] | undefined };

function assertPatch(shown: NotificationSpec, patch: unknown): asserts patch is Patch {
  checkArgument('update', patchShape(shown.mode), patch);
}

/**
 * What a notification shows after `update(patch)` (34-02-03 §5). A member that is `undefined` leaves
 * what was shown. A new `mode` drops the shown `progress` or `actions` it may not have.
 *
 * @param shown stays as it is
 * @param patch a `Partial<NotificationSpec>`, not checked yet
 * @throws when `patch` has a wrong member, or brings one that the mode after it may not have. The
 *   message names the call and the member: `update: title: …`
 */
export function updateNotification(shown: NotificationSpec, patch: unknown): NotificationSpec {
  assertPatch(shown, patch);
  const { mode = shown.mode, tone = shown.tone, title = shown.title } = patch;
  const { body = shown.body, origin = shown.origin, to = shown.to } = patch;
  const progress = mode === 'flash' ? undefined : (patch.progress ?? shown.progress);
  const actions = mode === 'confirm' ? (patch.actions ?? shown.actions) : undefined;
  return {
    mode,
    tone,
    title,
    ...(body === undefined ? {} : { body }),
    ...(origin === undefined ? {} : { origin }),
    ...(to === undefined ? {} : { to }),
    ...(actions === undefined ? {} : { actions }),
    ...(progress === undefined ? {} : { progress }),
  };
}
