import { once } from 'node:events';
import { connect, type Socket } from 'node:net';
import type { Endpoint } from '@kapsle/simulator';
import { onTestFinished } from 'vitest';

import { openSerial } from './modbus-rtu.js';

/** A client of a raw line, which carries bytes and no frames (simulator/01 §6). */
export interface RawClient {
  write(bytes: Uint8Array): void;
  /** Every byte received. */
  readonly unread: Buffer;
  /** Resolves when the line is gone. */
  readonly closed: Promise<void>;
}

/** Opens a raw line of either transport. It is closed after the test. Rejects when it cannot be. */
export async function openRaw(endpoint: Endpoint): Promise<RawClient> {
  return endpoint.kind === 'serial' ? openSerial(endpoint) : openTcp(endpoint.host, endpoint.port);
}

async function openTcp(host: string, port: number): Promise<RawClient> {
  const socket: Socket = connect({ host, port });
  onTestFinished(() => {
    socket.destroy();
  });
  await once(socket, 'connect');

  let unread = Buffer.alloc(0);
  socket.on('data', (chunk: Buffer) => {
    unread = Buffer.concat([unread, chunk]);
  });
  // A dropped line may read as a reset; `close` follows.
  socket.on('error', () => undefined);
  const closed = new Promise<void>((resolve) => {
    socket.on('close', () => {
      resolve();
    });
  });

  return {
    write: (bytes) => {
      socket.write(bytes);
    },
    get unread() {
      return unread;
    },
    closed,
  };
}
