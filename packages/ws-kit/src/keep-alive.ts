import { millis, type Clock } from '@kapsle/module-sdk';
import type { WebSocket } from 'ws';

/** 33 §11 */
const PING_INTERVAL_MS = millis(30_000);

/** Pings `socket` until it closes; one that has not ponged since the last ping is terminated. */
export function keepAlive(socket: WebSocket, clock: Clock): void {
  const closed = new AbortController();
  let ponged = true;
  socket.on('pong', () => {
    ponged = true;
  });
  socket.on('close', () => {
    closed.abort();
  });
  const next = (): void => {
    clock.sleep(PING_INTERVAL_MS, closed.signal).then(
      () => {
        if (!ponged) {
          socket.terminate();
          return;
        }
        ponged = false;
        socket.ping();
        next();
      },
      // aborted: the socket closed
      () => undefined,
    );
  };
  next();
}
