import type { Value } from '@kapsle/client';
import type { DriverId } from '@kapsle/module-sdk';

import type { Session } from './session.js';

/** One `$introspect` answer on its way to one session (33 §7). */
export interface IntrospectCtx {
  readonly session: Session;
  readonly driver: DriverId;
  /** What the session gets; `afterIntrospect` filters or annotates it. */
  payload: Value;
}
