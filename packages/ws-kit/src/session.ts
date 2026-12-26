import type { ClientHello, Control } from '@kapsle/client';

import type { Upgrade } from './upgrade.js';

/** One client connection, as an extension sees it (33 §7). */
export interface Session {
  readonly id: string;
  readonly hello: ClientHello;
  readonly upgrade: Upgrade;
  /** Memory only; one key per extension. */
  readonly state: Record<string, unknown>;
  send(msg: Control): void;
  /** The client's next control message of `type`. Only inside `onConnection`. */
  receive(type: string, timeoutMs: number): Promise<Control>;
  close(code: number, reason?: string): void;
}
