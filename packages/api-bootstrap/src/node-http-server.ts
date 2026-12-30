import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';

import type { CreateHttpServer, HttpHandler, HttpRequest, HttpResponse } from './http-server.js';

/** The largest body taken: the setup form is a few hundred bytes. */
const MAX_BODY_BYTES = 16 * 1024;
/** How long a client has to send its request, so a stalled one does not hold a socket. */
const REQUEST_TIMEOUT_MS = 10_000;
/** What `close` gives the requests in flight: the drain of an api takes 2 s at most (29 §3). */
const CLOSE_TIMEOUT_MS = 2_000;

/** The body as text; `undefined` when it is over the cap. */
async function readBody(request: IncomingMessage): Promise<string | undefined> {
  const chunks: Buffer[] = [];
  let size = 0;
  // Read to the end even when over: a socket closed with unread data loses the answer.
  for await (const chunk of request) {
    if (!Buffer.isBuffer(chunk)) continue;
    size += chunk.length;
    if (size <= MAX_BODY_BYTES) chunks.push(chunk);
  }
  return size > MAX_BODY_BYTES ? undefined : Buffer.concat(chunks).toString('utf8');
}

function headersOf(request: IncomingMessage): HttpRequest['headers'] {
  return Object.fromEntries(
    Object.entries(request.headers).flatMap(([name, value]) =>
      typeof value === 'string' ? [[name, value]] : [],
    ),
  );
}

function send(response: ServerResponse, answer: HttpResponse): void {
  // No connection outlives its answer, so `close` has nothing idle to wait for.
  response.writeHead(answer.status, { ...answer.headers, connection: 'close' });
  response.end(answer.body);
}

async function serve(
  handler: HttpHandler,
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const body = await readBody(request);
  if (body === undefined) {
    send(response, { status: 413, headers: {}, body: '' });
    return;
  }
  const { method = 'GET', url = '/' } = request;
  send(response, await handler({ method, path: url, headers: headersOf(request), body }));
}

/** A request the handler or the socket failed: logged, and answered when it still can be. */
function fail(response: ServerResponse, error: unknown): void {
  process.emitWarning(`bootstrap: a request failed: ${String(error)}`);
  if (response.headersSent) response.destroy();
  else send(response, { status: 500, headers: {}, body: '' });
}

function closeServer(server: Server): Promise<void> {
  return new Promise((resolve) => {
    const force = setTimeout(() => {
      server.closeAllConnections();
    }, CLOSE_TIMEOUT_MS);
    // An error says only that it was not listening, which is what was asked for.
    server.close(() => {
      clearTimeout(force);
      resolve();
    });
    server.closeIdleConnections();
  });
}

/** {@link CreateHttpServer} over `node:http` (03 §6.1). */
export const createNodeHttpServer: CreateHttpServer = (handler) => {
  let server: Server | undefined;
  let closing = Promise.resolve();

  return {
    listen(host, port) {
      const next = createServer(
        { requestTimeout: REQUEST_TIMEOUT_MS, headersTimeout: REQUEST_TIMEOUT_MS },
        (request, response) => {
          serve(handler, request, response).catch((error: unknown) => {
            fail(response, error);
          });
        },
      );
      server = next;
      return new Promise((resolve, reject) => {
        next.once('error', reject);
        next.listen(port, host, () => {
          next.off('error', reject);
          next.on('error', (error) => {
            process.emitWarning(`bootstrap: the HTTP server failed: ${error.message}`);
          });
          resolve();
        });
      });
    },
    close() {
      if (server !== undefined) {
        closing = closeServer(server);
        server = undefined;
      }
      return closing;
    },
  };
};
