import type { ClientSocket } from './client-socket.js';

/** What a test replaces (basics/03 §1.1.6). Production passes none of it. */
export interface ClientDeps {
  /** Default: the global `WebSocket`. */
  readonly connect?: (url: string) => ClientSocket;
  /** Runs `then` after `ms` and returns the cancel. Default: `setTimeout`. */
  readonly delay?: (ms: number, then: () => void) => () => void;
  /** The reconnect jitter, `0 <= n < 1`. Default: `Math.random`. */
  readonly random?: () => number;
}
