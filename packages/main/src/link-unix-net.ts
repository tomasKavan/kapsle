import { mkdir, rm } from 'node:fs/promises';
import { createConnection, createServer, type Socket } from 'node:net';

import type { LinkNet, LinkSocket, LinkSocketHandlers } from './link-net.js';

/** The `LinkNet` of a running instance: real Unix sockets and files. */
export const linkUnixNet: LinkNet = {
  connect(path) {
    return new Promise((resolve) => {
      const socket = createConnection(path);
      const fail = (error: Error): void => {
        resolve({ ok: false, detail: error.message });
      };
      socket.once('error', fail);
      socket.once('connect', () => {
        socket.off('error', fail);
        resolve({ ok: true, socket: linkSocket(socket) });
      });
    });
  },

  listen(path, onConnection, onError) {
    return new Promise((resolve, reject) => {
      const server = createServer((socket) => {
        onConnection(linkSocket(socket));
      });
      server.once('error', reject);
      server.listen(path, () => {
        server.off('error', reject);
        // A failed accept loses only that connection, and the connecting side retries it.
        server.on('error', (error) => {
          onError?.(error.message);
        });
        resolve({
          close() {
            // Node removes the socket file at once; the callback would wait for the connections.
            server.close();
            return Promise.resolve();
          },
        });
      });
    });
  },

  remove(path) {
    return rm(path, { force: true });
  },

  async makeDir(path) {
    await mkdir(path, { recursive: true, mode: 0o700 });
  },
};

function linkSocket(socket: Socket): LinkSocket {
  let closed = false;
  let handlers: LinkSocketHandlers | undefined;
  let broken: string | undefined;
  // An error always ends in `close`, which is where the owner hears of it.
  socket.on('error', (error) => {
    broken = error.message;
  });
  socket.once('close', () => {
    closed = true;
    handlers?.onClose(broken);
  });
  return {
    start(started) {
      handlers = started;
      if (closed) {
        queueMicrotask(() => {
          started.onClose(broken);
        });
        return;
      }
      socket.on('data', (chunk: Buffer) => {
        started.onData(chunk);
      });
      socket.on('drain', () => {
        started.onDrain?.();
      });
    },
    write(data) {
      if (socket.writable) socket.write(data);
    },
    isBlocked() {
      // Only a write that filled the buffer is followed by `drain`.
      return !closed && socket.writableNeedDrain;
    },
    close() {
      socket.destroy();
    },
  };
}
