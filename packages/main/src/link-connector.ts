import { millis } from '@kapsle/module-sdk';
import type { Clock, Logger } from '@kapsle/module-sdk';

import { isLinkEnvelope, type LinkEnvelope } from './link-envelope.js';
import { createLinkFaultLog } from './link-fault-log.js';
import { createFrameReceiver, encodeFrame } from './link-frames.js';
import type { LinkHello } from './link-hello.js';
import type { LinkDeps, LinkSocket } from './link-net.js';
import { linkUnixNet } from './link-unix-net.js';

// The backoff numbers are not designed: 05 §11 only asks for a retry with backoff.
const FIRST_DELAY_MS = 100;
const MAX_DELAY_MS = 5_000;
// A connection that stayed up this long starts the delay again, see `connectLink`.
const STABLE_MS = 5_000;

/** Options of `connectLink`. */
export interface LinkConnectorOptions {
  /** The socket of the driver, see `linkSocketPath`. */
  readonly path: string;
  /** Sent first on every connection. */
  readonly hello: LinkHello;
  /** Times the retries. */
  readonly clock: Clock;
  /** Hears of the faults of the link, see `LinkFaultKind`. */
  readonly log: Logger;
  /** Connected, and the hello is sent: what is sent from here on follows it. */
  onUp(): void;
  /** The connection that was up is gone. */
  onDown(): void;
  onEnvelope(envelope: LinkEnvelope): void;
  /** See `LinkSocketHandlers.onDrain`. */
  onDrain?(): void;
}

/** The connecting side of one link. */
export interface LinkConnector {
  /** `false` when the link is down: nothing was sent, and nothing is queued. */
  send(envelope: LinkEnvelope): boolean;
  /** See `LinkSocket.isBlocked`; `false` when the link is down. */
  isBlocked(): boolean;
  /** Closes the connection and ends the retries. No callback is called after it. */
  close(): void;
}

/**
 * Keeps one link to a driver open (05 §11). A connection that cannot be made or that drops is
 * retried with a growing delay, up to a ceiling. The delay starts again from its first value only
 * after a connection that stayed up for at least 5 s on the `Clock`; one that drops sooner lets it
 * keep growing. A frame that is no envelope drops the connection.
 */
export function connectLink(options: LinkConnectorOptions, deps: LinkDeps = {}): LinkConnector {
  const net = deps.net ?? linkUnixNet;
  const stop = new AbortController();
  const report = createLinkFaultLog(options.log, options.path);
  /** The connection that is up. */
  let current: LinkSocket | undefined;

  // A call, so the compiler does not take the answer from before an `await`.
  const stopped = (): boolean => stop.signal.aborted;

  const drop = (): void => {
    const socket = current;
    current = undefined;
    socket?.close();
  };

  /** Runs one connection until it is gone. */
  const serve = (socket: LinkSocket): Promise<void> =>
    new Promise((resolve) => {
      const receive = (value: unknown): boolean => {
        if (current !== socket) return false;
        if (!isLinkEnvelope(value)) {
          report('bad-envelope');
          return false;
        }
        options.onEnvelope(value);
        return true;
      };
      socket.write(encodeFrame(options.hello));
      current = socket;
      options.onUp();
      socket.start({
        onData: createFrameReceiver(receive, (badJson) => {
          if (badJson && current === socket) report('bad-json');
          drop();
        }),
        onDrain() {
          if (current === socket) options.onDrain?.();
        },
        onClose(error) {
          if (error !== undefined) report('socket-error', error);
          current = undefined;
          if (!stop.signal.aborted) options.onDown();
          resolve();
        },
      });
    });

  const run = async (): Promise<void> => {
    let delay = FIRST_DELAY_MS;
    while (!stop.signal.aborted) {
      const connection = await net.connect(options.path);
      const socket = connection.ok ? connection.socket : undefined;
      // `close` may have been called while connecting.
      if (stopped()) {
        socket?.close();
        return;
      }
      if (!connection.ok) report('connect-failed', connection.detail);
      else {
        const upSince = options.clock.now();
        await serve(connection.socket);
        if (options.clock.now() - upSince >= STABLE_MS) delay = FIRST_DELAY_MS;
      }
      // Rejects only when `close` aborts it, also when that happened before the call.
      await options.clock.sleep(millis(delay), stop.signal).catch((reason: unknown) => {
        if (!stop.signal.aborted) throw reason;
      });
      delay = Math.min(delay * 2, MAX_DELAY_MS);
    }
  };

  void run();

  return {
    send(envelope) {
      if (current === undefined) return false;
      current.write(encodeFrame(envelope));
      return true;
    },
    isBlocked() {
      return current?.isBlocked() ?? false;
    },
    close() {
      stop.abort();
      drop();
    },
  };
}
