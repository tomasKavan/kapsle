import type { LinkEnvelope } from './link-envelope.js';
import type { LinkHello } from './link-hello.js';
import type { LinkDeps } from './link-net.js';

/** One accepted link, after its hello. */
export interface LinkPeer {
  /** Who is at the other end (05 §11). */
  readonly hello: LinkHello;
  /** `false` when the link is closed: nothing was sent. */
  send(envelope: LinkEnvelope): boolean;
  close(): void;
}

/** What one link reports. */
export interface LinkPeerHandlers {
  onEnvelope(envelope: LinkEnvelope): void;
  /** Called once, whichever side ended the link. */
  onClose(): void;
}

/** Options of `createLinkListener`. */
export interface LinkListenerOptions {
  /** See `linkSocketPath`. */
  readonly path: string;
  /** Called for each connection, once its hello has arrived. */
  accept(peer: LinkPeer): LinkPeerHandlers;
}

/** The listening side of a driver's links. */
export interface LinkListener {
  /** Stops listening and closes every connection. */
  close(): Promise<void>;
}

/**
 * Binds a driver's socket (05 §11), creating its directory and removing a stale socket file first.
 * A connection whose first frame is not a hello, or that later sends a frame that is no envelope, is
 * closed.
 */
export function createLinkListener(
  options: LinkListenerOptions,
  deps?: LinkDeps,
): Promise<LinkListener> {
  return Promise.reject(new Error('NotImplemented', { cause: [options, deps] }));
}
