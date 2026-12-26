import type { WireRequest } from '@kapsle/client';

import type { Session } from './session.js';

/** A `GET`, `SET` or `CALL` on an extension's own address (33 §7). */
export interface ApiRequestCtx {
  readonly session: Session;
  readonly msg: WireRequest;
  refuse(error: { kind: string; code: string; detail?: string }): never;
}
