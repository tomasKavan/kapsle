import { STATUS_CODES, type IncomingMessage } from 'node:http';
import type { Duplex } from 'node:stream';

import type { Clock, Logger } from '@kapsle/module-sdk';
import { WebSocketServer } from 'ws';

import type { Forwarded } from './create-forwarding.js';
import { keepAlive } from './keep-alive.js';
import type { SessionHost } from './session-host.js';
import { socketConnection } from './socket-connection.js';

export interface UpgradeHandlerOptions {
  readonly publicUrl: URL;
  readonly forwarded: (req: IncomingMessage) => Forwarded;
  readonly host: SessionHost;
  /** True from `drain` on: an upgrade is 503. */
  readonly draining: () => boolean;
  readonly maxSessions: number;
  readonly maxMessageBytes: number;
  readonly clock: Clock;
  readonly log: Logger;
}

function reject(socket: Duplex, status: number): void {
  socket.once('finish', () => {
    socket.destroy();
  });
  socket.end(
    `HTTP/1.1 ${String(status)} ${STATUS_CODES[status] ?? ''}\r\n` +
      'Connection: close\r\nContent-Length: 0\r\n\r\n',
  );
}

function headersOf(req: IncomingMessage): Record<string, string> {
  return Object.fromEntries(
    Object.entries(req.headersDistinct).map(([name, values = []]) => [name, values.join(', ')]),
  );
}

/** The upgrade to `/ws`: `Origin`, the session limit, then the session protocol (33 §2, §11). */
export function createUpgradeHandler(
  options: UpgradeHandlerOptions,
): (req: IncomingMessage, socket: Duplex, head: Buffer) => void {
  const { publicUrl, host, clock, log } = options;
  // its `clients` are the open sockets, also those before the hello
  const server = new WebSocketServer({ noServer: true, maxPayload: options.maxMessageBytes });

  return (req, socket, head) => {
    // Node leaves an upgraded socket without a listener, and an unheard `error` ends the process
    socket.on('error', (error) => {
      log.debug('socket failed', { reason: error.message });
    });
    const { origin } = req.headers;
    if (options.draining()) reject(socket, 503);
    else if (req.url?.split('?')[0] !== '/ws') reject(socket, 404);
    else if (origin !== undefined && origin !== publicUrl.origin) reject(socket, 403);
    else if (server.clients.size >= options.maxSessions) reject(socket, 503);
    else {
      const upgrade = { ip: options.forwarded(req).ip, headers: headersOf(req) };
      server.handleUpgrade(req, socket, head, (ws) => {
        // `ws` closes the socket itself, e.g. with 1009 above `maxPayload`
        ws.on('error', (error) => {
          log.debug('WebSocket failed', { reason: error.message });
        });
        keepAlive(ws, clock);
        host.acceptConnection(socketConnection(ws), upgrade);
      });
    }
  };
}
