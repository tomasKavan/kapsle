import { once } from 'node:events';
import { createServer, type Server, type Socket } from 'node:net';

import type { Endpoint } from './endpoint.js';
import { mbapFrameLength } from './mbap.js';
import type { Wire } from './slave.js';

/** A Modbus TCP line on `127.0.0.1` (simulator/01 §2). */
export interface TcpLine {
  readonly wire: Wire;
  /** Listens on a free port. */
  listen(): Promise<Endpoint>;
  close(): Promise<void>;
}

const HOST = '127.0.0.1';

/**
 * @param receive takes one whole frame; `send` answers on the connection the frame came from
 */
export function createTcpLine(receive: (frame: Uint8Array, send: Wire['send']) => void): TcpLine {
  const sockets = new Set<Socket>();
  let server: Server;
  let port = 0;
  let down: NodeJS.Timeout | undefined;

  function accept(socket: Socket): void {
    sockets.add(socket);
    // A master may reset the connection; `close` follows.
    socket.on('error', () => socket.destroy());
    socket.on('close', () => sockets.delete(socket));
    const send = (bytes: Uint8Array): void => {
      if (socket.writable) socket.write(bytes);
    };

    let unread = Buffer.alloc(0);
    socket.on('data', (chunk) => {
      unread = Buffer.concat([unread, chunk]);
      // A frame may drop the line: nothing after it is read.
      while (!socket.destroyed) {
        const length = mbapFrameLength(unread);
        if (length === undefined || unread.length < length) break;
        const frame = unread.subarray(0, length);
        unread = unread.subarray(length);
        receive(frame, send);
      }
    });
  }

  async function open(): Promise<void> {
    server = createServer({ noDelay: true }, accept);
    server.listen(port, HOST);
    await once(server, 'listening');
  }

  /** Stops listening and drops every connection. */
  function shut(): Promise<void> {
    // The callback's only error is that the line is already down.
    const closed = new Promise<void>((resolve) => {
      server.close(() => {
        resolve();
      });
    });
    for (const socket of sockets) socket.destroy();
    return closed;
  }

  return {
    wire: {
      send() {
        throw new Error('a TCP reply goes to the connection of its request');
      },
      drop(ms) {
        void shut();
        // A port that cannot be taken again is a broken simulator: the rejection stays unhandled.
        down = setTimeout(() => void open(), ms);
      },
    },
    async listen() {
      await open();
      const address = server.address();
      if (address === null || typeof address === 'string') throw new Error('no TCP address');
      port = address.port;
      return { kind: 'tcp', host: HOST, port };
    },
    close() {
      clearTimeout(down);
      return shut();
    },
  };
}
