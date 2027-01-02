import type { IncomingMessage, ServerResponse } from 'node:http';

import { millis, type Clock, type Logger } from '@kapsle/module-sdk';

import type { Forwarded } from './create-forwarding.js';
import type { Uploads } from './create-uploads.js';
import { emptyResponse } from './empty-response.js';
import type { HttpRoute } from './http-route.js';
import { readBody } from './read-body.js';
import { receiveUpload } from './receive-upload.js';
import type { RequestsInFlight } from './requests-in-flight.js';
import type { Routes } from './routes.js';

/** Our choice: a client waits for a route's answer, so a handler that hangs becomes a 500. */
const HANDLE_DEADLINE_MS = millis(30_000);

export interface RequestHandlerOptions {
  /** Where a GET on a `.local` name is redirected. Absent: no redirect. */
  readonly publicUrl: URL | undefined;
  /** `host:port` of a request without a `Host` header. */
  readonly defaultHost: string;
  readonly forwarded: (req: IncomingMessage) => Forwarded;
  readonly routes: Routes;
  /** Absent: `/upload` is 404. */
  readonly uploads: Uploads | undefined;
  readonly maxBodyBytes: number;
  /** Tracks every request; from its `drain` on a new one is 503. */
  readonly requests: RequestsInFlight;
  readonly clock: Clock;
  readonly log: Logger;
}

/** A host name or a bracketed IPv6 address, with an optional port: nothing that alters a URL. */
const HOST = /^(\[[0-9a-f:.]+\]|[a-z0-9._-]+)(:\d{1,5})?$/i;

/** A host name as compared: lower case, no trailing dot. */
function canonical(hostname: string): string {
  return hostname.toLowerCase().replace(/\.$/, '');
}

/** Reads the whole response; returns the write, so a late one writes nothing. */
async function prepare(res: ServerResponse, response: Response): Promise<() => void> {
  const body = Buffer.from(await response.arrayBuffer());
  return () => {
    res.statusCode = response.status;
    for (const [name, value] of response.headers) res.setHeader(name, value);
    // iterating `Headers` yields each cookie alone, so the last one would win
    const cookies = response.headers.getSetCookie();
    if (cookies.length > 0) res.setHeader('set-cookie', cookies);
    res.end(body);
  };
}

/** The HTTP side of a listener: the `.local` redirect, `/health`, `/upload` and the routes (33 §8). */
export function createRequestHandler(
  options: RequestHandlerOptions,
): (req: IncomingMessage, res: ServerResponse) => void {
  const { publicUrl, routes, uploads, requests, clock, log } = options;
  const redirect = publicUrl && {
    base: `${publicUrl.origin}${publicUrl.pathname.replace(/\/+$/, '')}`,
    name: canonical(publicUrl.hostname),
  };

  const run = async (
    route: HttpRoute,
    request: Request,
    ip: string,
    res: ServerResponse,
  ): Promise<void> => {
    const settled = new AbortController();
    const deadline = clock.sleep(HANDLE_DEADLINE_MS, settled.signal).then(() => {
      throw new Error('the route did not answer in time');
    });
    try {
      // async, so a `handle` that throws at once still reaches the race, which hears `deadline`
      const answer = async () => prepare(res, await route.handle(request, { ip }));
      const write = await Promise.race([answer(), deadline]);
      write();
    } finally {
      settled.abort();
    }
  };

  const handle = async (req: IncomingMessage, res: ServerResponse): Promise<void> => {
    const { ip, scheme, host = options.defaultHost } = options.forwarded(req);
    const target = req.url ?? '';
    const full = `${scheme}://${host}${target}`;
    if (!HOST.test(host) || !target.startsWith('/') || !URL.canParse(full)) {
      emptyResponse(res, 400);
      return;
    }
    const url = new URL(full);
    const name = canonical(url.hostname);
    // `publicUrl`'s own `.local` name would redirect to itself (30 §12)
    if (redirect && req.method === 'GET' && name.endsWith('.local') && name !== redirect.name) {
      emptyResponse(res, 308, { location: redirect.base + target });
      return;
    }
    if (req.method === 'GET' && url.pathname === '/health') {
      res.writeHead(200, { 'content-type': 'application/json' }).end('{"ok":true}');
      return;
    }
    // not through `readBody`: its limit is the ref's, not `maxMessageBytes`
    if (uploads !== undefined && req.method === 'POST' && url.pathname === '/upload') {
      await receiveUpload(uploads, req, res, log);
      return;
    }
    const route = routes.match(req.method ?? '', url.pathname);
    if (route === undefined) {
      emptyResponse(res, 404);
      return;
    }
    const body = await readBody(req, options.maxBodyBytes);
    if (body.kind === 'aborted') return;
    if (body.kind === 'too-large') {
      emptyResponse(res, 413);
      return;
    }
    const headers = new Headers();
    for (const [key, values = []] of Object.entries(req.headersDistinct)) {
      for (const value of values) headers.append(key, value);
    }
    const request = new Request(url, {
      method: route.method,
      headers,
      // a web `Request` refuses a body on GET
      ...(route.method === 'POST' ? { body: body.bytes } : {}),
    });
    await run(route, request, ip, res);
  };

  return (req, res) => {
    if (requests.draining) {
      req.resume();
      emptyResponse(res, 503);
      return;
    }
    const handled = handle(req, res).catch((error: unknown) => {
      log.error('HTTP request failed', error, { method: req.method, url: req.url });
      if (res.headersSent) res.destroy();
      else emptyResponse(res, 500);
    });
    void requests.track(handled);
  };
}
