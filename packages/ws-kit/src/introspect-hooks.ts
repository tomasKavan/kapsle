import type { Value } from '@kapsle/client';
import type { DriverId } from '@kapsle/module-sdk';

import type { HostedExtension } from './hosted-extension.js';
import type { IntrospectCtx } from './introspect-ctx.js';
import type { Session } from './session.js';

/**
 * What a session gets of an `$introspect` answer (33 §7).
 *
 * @throws what a hook threw; nothing of the answer may go out then
 */
export function introspectFor(
  extensions: readonly HostedExtension[],
  session: Session,
  driver: DriverId,
  payload: Value,
): Value {
  const ctx: IntrospectCtx = { session, driver, payload };
  for (const { extension } of extensions) extension.beforeIntrospect?.(ctx);
  for (const { extension } of extensions.toReversed()) extension.afterIntrospect?.(ctx);
  return ctx.payload;
}
