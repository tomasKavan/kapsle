import type { WireRequest } from '@kapsle/client';

import type { Session } from './session.js';

/** What `beforeRequest` gets (33 §7). */
export interface RequestCtx {
  readonly session: Session;
  /** As the client sent it, `actor` members included (33 §5). */
  readonly sent: WireRequest;
  /** What is relayed; a hook may change it. */
  msg: WireRequest;
  /** Answers the request with this wire error; the driver never sees it (29 §5). */
  refuse(error: { kind: string; code: string; detail?: string }): void;
}
