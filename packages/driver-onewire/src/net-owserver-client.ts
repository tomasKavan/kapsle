import { connect, type Socket } from 'node:net';

import type { Clock, Millis } from '@kapsle/module-sdk';

import type { OwserverClient } from './owserver-client.js';

// The message types and flags of the owserver protocol (owfs.org, "owserver protocol").
const MSG_READ = 2;
const MSG_DIRALL = 7;
/** Marks a client of the protocol; ids then read `28.67C6697351FF`, temperatures are Celsius. */
const FLAGS = 0x0000_0100;
/** Six 32-bit big-endian integers. */
const HEADER = 24;
/** The longest value asked for, the usual buffer of the OWFS clients. */
const READ_SIZE = 65_536;

const ROM_ID = /^[0-9A-F]{2}\.[0-9A-F]{12}$/;

/** Sends one request on `socket` and answers the payload of the reply. */
function exchange(socket: Socket, type: number, path: string, size: number): Promise<Buffer> {
  const payload = Buffer.from(`${path}\0`);
  const header = Buffer.alloc(HEADER);
  // version, payload length, type, flags, size, offset
  [0, payload.length, type, FLAGS, size, 0].forEach((value, index) => {
    header.writeInt32BE(value, index * 4);
  });

  return new Promise((resolve, reject) => {
    let received = Buffer.alloc(0);
    socket.on('connect', () => socket.write(Buffer.concat([header, payload])));
    socket.on('data', (chunk) => {
      received = Buffer.concat([received, chunk]);
      while (received.length >= HEADER) {
        const length = received.readInt32BE(4);
        // A negative length is a keep-alive: `owserver` is still working.
        if (length < 0) {
          received = received.subarray(HEADER);
          continue;
        }
        if (received.length < HEADER + length) return;
        const result = received.readInt32BE(8);
        if (result < 0) reject(new Error(`owserver: error ${String(result)} for ${path}`));
        else resolve(received.subarray(HEADER, HEADER + length));
        return;
      }
    });
    socket.on('error', reject);
    // A no-op after `resolve`.
    socket.on('close', () => {
      reject(new Error(`owserver: connection closed before the answer for ${path}`));
    });
  });
}

/** The `owserver` client over TCP (16 §1, §10.1). Every request has the deadline `timeoutMs`. */
export function netOwserverClient(
  endpoint: { readonly host: string; readonly port: number },
  { clock, timeoutMs }: { readonly clock: Clock; readonly timeoutMs: Millis },
): OwserverClient {
  const open = new Set<Socket>();

  const request = async (type: number, path: string, size: number): Promise<string> => {
    const socket = connect(endpoint.port, endpoint.host);
    open.add(socket);
    const done = new AbortController();
    clock.sleep(timeoutMs, done.signal).then(
      () => socket.destroy(new Error(`owserver: no answer for ${path} in time`)),
      // Aborted: the answer came first.
      () => undefined,
    );
    try {
      const answer = await exchange(socket, type, path, size);
      return answer.toString('latin1').replace(/\0.*$/s, '');
    } finally {
      done.abort();
      open.delete(socket);
      socket.destroy();
    }
  };

  return {
    async dir() {
      const listing = await request(MSG_DIRALL, '/', 0);
      return listing
        .split(',')
        .map((entry) => entry.slice(entry.lastIndexOf('/') + 1))
        .filter((name) => ROM_ID.test(name));
    },
    async read(romId, attribute) {
      const text = (await request(MSG_READ, `/${romId}/${attribute}`, READ_SIZE)).trim();
      const number = Number(text);
      return text !== '' && Number.isFinite(number) ? number : text;
    },
    close() {
      for (const socket of open) socket.destroy();
    },
  };
}
