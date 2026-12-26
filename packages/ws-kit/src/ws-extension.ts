import type { Control } from '@kapsle/client';

import type { HttpRoute } from './http-route.js';
import type { Session } from './session.js';

/** A WS extension as created at the api's start (33 §7). */
export interface WsExtension {
  /** Control types it owns. */
  readonly messageTypes?: readonly string[];
  /** Throw `ws.refusal(code)` to close the connection with that code. */
  onConnection?(session: Session): Promise<void>;
  /** Gets the control messages of its types, once the session is open. */
  onMessage?(session: Session, msg: Control): void | Promise<void>;
  /**
   * The one place to clean up (33 §7). When the connection ends, before or after the server hello,
   * every extension whose place in the list was reached gets it once, also one that refused, threw
   * or has no `onConnection`. A running `onConnection` settles first.
   */
  onClose?(session: Session): void;
  /** Its HTTP routes (33 §8). */
  httpRoutes?(): readonly HttpRoute[];
  /** Its keys of the mDNS TXT record (33 §8). */
  mdnsTxt?(): Readonly<Record<string, string>>;
}
