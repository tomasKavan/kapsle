import type { Limits } from './limits.js';

/** Opens the session (33 §2). */
export interface ServerHello {
  readonly type: 'hello';
  readonly v: 1;
  /** The SPA warns before a change reloads this api (03 §7). */
  readonly apiId: string;
  /** A remote's version, checked by 19 §7. */
  readonly kapsleVersion: string;
  /** The session id, sent inside as `Origin.client` (33 §5). */
  readonly session: string;
  readonly limits: Limits;
}
