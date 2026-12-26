import type { ListenOptions } from './listen-options.js';
import type { SessionHostOptions } from './session-host-options.js';

/**
 * What a listener and its session host are built from. Its `clock` also times the ping, its
 * `limits.maxMessageBytes` also bounds an HTTP body.
 */
export interface WsListenerOptions extends SessionHostOptions {
  readonly listen: ListenOptions;
  /** Its origin is the one allowed. Absent: `http(s)://<hostname>:<port>` (33 §10). */
  readonly publicUrl?: string;
  /** IPs or CIDRs whose `X-Forwarded-*` headers are believed (33 §8). Absent: none. */
  readonly trustedProxies?: readonly string[];
  /** Advertise by mDNS (33 §8). Absent: true. */
  readonly mdns?: boolean;
  /** Open WebSockets at most (33 §11). Absent: 64. */
  readonly maxSessions?: number;
}
