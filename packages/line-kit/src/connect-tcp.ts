import { Socket } from 'node:net';

import type { LineLink, LineLinkResult } from './line-link.js';

function linkOf(socket: Socket, failure: () => string): LineLink {
  return {
    start(events) {
      const lost = (): void => {
        events.onLost(failure());
      };
      socket.on('data', (bytes: Buffer) => {
        events.onData(bytes);
      });
      socket.on('end', lost);
      socket.on('close', lost);
      if (socket.destroyed) lost();
    },
    write: (bytes) =>
      new Promise((resolve, reject) => {
        // A copy: the caller may reuse its buffer while the socket still holds it.
        socket.write(Buffer.from(bytes), (error) => {
          if (error) reject(error);
          else resolve();
        });
      }),
    flush: () => Promise.resolve(),
    close() {
      socket.destroy();
      return Promise.resolve();
    },
  };
}

/** One attempt to connect to a TCP peer; `signal` gives it up. */
export function connectTcp(
  host: string,
  port: number,
  signal: AbortSignal,
): Promise<LineLinkResult> {
  return new Promise((resolve) => {
    const socket = new Socket();
    let failure = 'the peer closed the connection';
    const abandon = (): void => {
      socket.destroy();
      resolve({ ok: false, detail: 'given up' });
    };
    // Stays for the life of the socket: an `error` without a listener ends the process.
    socket.on('error', (error) => {
      failure = error.message;
      signal.removeEventListener('abort', abandon);
      socket.destroy();
      resolve({ ok: false, detail: failure });
    });
    socket.once('connect', () => {
      signal.removeEventListener('abort', abandon);
      resolve({ ok: true, link: linkOf(socket, () => failure) });
    });
    signal.addEventListener('abort', abandon, { once: true });
    // A consumer's frames are small and timed: they must not wait for Nagle.
    socket.setNoDelay(true);
    socket.connect(port, host);
  });
}
