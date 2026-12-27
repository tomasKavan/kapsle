import { once } from 'node:events';
import { createServer, type Server, type Socket } from 'node:net';

import type { Accept, Line } from './line.js';

const HOST = '127.0.0.1';

/** A line on TCP, on `127.0.0.1` and a free port (simulator/01 §2). */
export function createTcpLine(accept: Accept): Line {
  const sockets = new Set<Socket>();
  let server: Server;
  let port = 0;
  /** Settles when the line listens; unset while it is dropped. */
  let up: Promise<void> | undefined;
  let closed = false;

  function connected(socket: Socket): void {
    sockets.add(socket);
    // A client may reset the connection; `close` follows.
    socket.on('error', () => socket.destroy());
    socket.on('close', () => sockets.delete(socket));
    const read = accept({
      send: (bytes) => {
        if (socket.writable) socket.write(bytes);
      },
      get gone() {
        return socket.destroyed;
      },
    });
    socket.on('data', read);
  }

  async function open(): Promise<void> {
    server = createServer({ noDelay: true }, connected);
    server.listen(port, HOST);
    await once(server, 'listening');
  }

  /** Stops listening and drops every connection. */
  function shut(): Promise<void> {
    // The callback's only error is that the line is already down.
    const down = new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
    for (const socket of sockets) socket.destroy();
    return down;
  }

  return {
    async listen() {
      up = open();
      await up;
      const address = server.address();
      if (address === null || typeof address === 'string') throw new Error('no TCP address');
      port = address.port;
      return { kind: 'tcp', host: HOST, port };
    },
    send(bytes) {
      for (const socket of sockets) if (socket.writable) socket.write(bytes);
    },
    drop() {
      up = undefined;
      return shut();
    },
    restore() {
      if (closed) return Promise.resolve();
      up ??= open();
      return up;
    },
    async close() {
      closed = true;
      // A server that is still coming up would listen after it was shut.
      await up;
      await shut();
    },
  };
}
