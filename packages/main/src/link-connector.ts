import type { Clock } from '@kapsle/module-sdk';

import type { LinkEnvelope } from './link-envelope.js';
import type { LinkHello } from './link-hello.js';
import type { LinkDeps } from './link-net.js';

/** Options of `connectLink`. */
export interface LinkConnectorOptions {
  /** The socket of the driver, see `linkSocketPath`. */
  readonly path: string;
  /** Sent first on every connection. */
  readonly hello: LinkHello;
  /** Times the retries. */
  readonly clock: Clock;
  /** Connected, and the hello is sent: what is sent from here on follows it. */
  onUp(): void;
  /** The connection that was up is gone. */
  onDown(): void;
  onEnvelope(envelope: LinkEnvelope): void;
}

/** The connecting side of one link. */
export interface LinkConnector {
  /** `false` when the link is down: nothing was sent, and nothing is queued. */
  send(envelope: LinkEnvelope): boolean;
  /** Closes the connection and ends the retries. No callback is called after it. */
  close(): void;
}

/**
 * Keeps one link to a driver open (05 §11). A connection that cannot be made or that drops is
 * retried with a growing delay, up to a ceiling. A frame that is no envelope drops the connection.
 */
export function connectLink(options: LinkConnectorOptions, deps?: LinkDeps): LinkConnector {
  throw new Error('NotImplemented', { cause: [options, deps] });
}
