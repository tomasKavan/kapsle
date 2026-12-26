import type { WireRequest, WireResponse } from '@kapsle/client';

import type { Session } from './session.js';

/** What `afterRequest` gets (33 §7). */
export interface ResponseCtx {
  readonly session: Session;
  readonly msg: WireRequest;
  /** What goes to the client; a hook may change it. */
  res: WireResponse;
}
