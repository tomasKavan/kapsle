import { dirname } from 'node:path';

import type { Logger } from '@kapsle/module-sdk';

import { isLinkEnvelope, type LinkEnvelope } from './link-envelope.js';
import { createLinkFaultLog, type ReportLinkFault } from './link-fault-log.js';
import { createFrameReceiver, encodeFrame } from './link-frames.js';
import { isLinkHello, type LinkHello } from './link-hello.js';
import type { LinkDeps, LinkSocket } from './link-net.js';
import { linkUnixNet } from './link-unix-net.js';

/** One accepted link, after its hello. */
export interface LinkPeer {
  /** Who is at the other end (05 §11). */
  readonly hello: LinkHello;
  /** `false` when the link is closed: nothing was sent. */
  send(envelope: LinkEnvelope): boolean;
  /** See `LinkSocket.isBlocked`. */
  isBlocked(): boolean;
  close(): void;
}

/** What one link reports. */
export interface LinkPeerHandlers {
  onEnvelope(envelope: LinkEnvelope): void;
  /** Called once, whichever side ended the link. */
  onClose(): void;
  /** See `LinkSocketHandlers.onDrain`. */
  onDrain?(): void;
}

/** Options of `createLinkListener`. */
export interface LinkListenerOptions {
  /** See `linkSocketPath`. */
  readonly path: string;
  /** Hears of the faults of the links, see `LinkFaultKind`. */
  readonly log: Logger;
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
export async function createLinkListener(
  options: LinkListenerOptions,
  deps: LinkDeps = {},
): Promise<LinkListener> {
  const net = deps.net ?? linkUnixNet;
  /** How to close each open connection. */
  const open = new Set<() => void>();
  let stopped = false;
  const report = createLinkFaultLog(options.log, options.path);

  await net.makeDir(dirname(options.path));
  await net.remove(options.path);
  const server = await net.listen(
    options.path,
    (socket) => {
      if (stopped) socket.close();
      else serve(socket, options, open, report);
    },
    (detail) => {
      report('accept-failed', detail);
    },
  );

  return {
    async close() {
      stopped = true;
      await server.close();
      for (const close of open) close();
    },
  };
}

/** Runs one accepted connection; `open` holds how to close it for as long as it is open. */
function serve(
  socket: LinkSocket,
  options: LinkListenerOptions,
  open: Set<() => void>,
  report: ReportLinkFault,
): void {
  let closed = false;
  let handlers: LinkPeerHandlers | undefined;
  const close = (): void => {
    closed = true;
    socket.close();
  };
  const greet = (hello: LinkHello): LinkPeerHandlers =>
    options.accept({
      hello,
      send(envelope) {
        if (closed) return false;
        socket.write(encodeFrame(envelope));
        return true;
      },
      isBlocked() {
        return !closed && socket.isBlocked();
      },
      close,
    });
  const receive = (value: unknown): boolean => {
    if (closed) return false;
    if (handlers === undefined) {
      if (!isLinkHello(value)) {
        report('bad-hello');
        return false;
      }
      handlers = greet(value);
    } else {
      if (!isLinkEnvelope(value)) {
        report('bad-envelope');
        return false;
      }
      handlers.onEnvelope(value);
    }
    return true;
  };

  open.add(close);
  socket.start({
    onData: createFrameReceiver(receive, (badJson) => {
      if (badJson && !closed) report('bad-json');
      close();
    }),
    onDrain() {
      if (!closed) handlers?.onDrain?.();
    },
    onClose(error) {
      if (error !== undefined) report('socket-error', error);
      closed = true;
      open.delete(close);
      handlers?.onClose();
    },
  });
}
