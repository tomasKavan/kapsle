import type { Control } from '@kapsle/client';

import type { Session } from './session.js';

/** A WS extension as created at the api's start (33 §7). */
export interface WsExtension {
  /** Control types it owns. */
  readonly messageTypes?: readonly string[];
  /** Throw `ws.refusal(code)` to close the connection with that code. */
  onConnection?(session: Session): Promise<void>;
  /** Gets the control messages of its types, once the session is open. */
  onMessage?(session: Session, msg: Control): void | Promise<void>;
  onClose?(session: Session): void;
}
