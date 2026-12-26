import type { Server } from 'node:http';
import type { Socket } from 'node:net';
import { hostname } from 'node:os';

import { millis } from '@kapsle/module-sdk';

import { createForwarding } from './create-forwarding.js';
import { createHttpServer } from './create-http-server.js';
import { createMdnsAdvertiser } from './create-mdns-advertiser.js';
import { createRequestHandler } from './create-request-handler.js';
import { createHost } from './create-session-host.js';
import { createUpgradeHandler } from './create-upgrade-handler.js';
import { DEFAULT_LIMITS } from './default-limits.js';
import { mdnsTxt } from './mdns.js';
import { createRoutes } from './routes.js';
import type { WsListenerDeps } from './ws-listener-deps.js';
import type { WsListenerOptions } from './ws-listener-options.js';
import type { WsListener } from './ws-listener.js';

/** 33 §11 */
const DEFAULT_MAX_SESSIONS = 64;
/** Our choice: time for the close handshakes and requests in flight, then the sockets are cut. */
const STOP_DEADLINE_MS = millis(1000);
/** RFC 6763 §4.1.1: an instance name is one DNS label. */
const MAX_INSTANCE_NAME = 63;

/** The bound port; rejects naming the wanted one (29 §9). */
function listen(server: Server, host: string, port: number): Promise<number> {
  return new Promise((resolve, reject) => {
    const failed = (error: Error): void => {
      reject(
        new Error(`cannot listen on port ${String(port)}: ${error.message}`, { cause: error }),
      );
    };
    server.once('error', failed);
    server.listen(port, host, () => {
      server.off('error', failed);
      const address = server.address();
      // a TCP server has an address object; the other forms are a pipe's and a closed server's
      if (address === null || typeof address === 'string') reject(new Error('no bound port'));
      else resolve(address.port);
    });
  });
}

/**
 * The configured `publicUrl`. Only an `http:` or `https:` URL has an origin to compare with: without
 * a scheme, `host:port` still parses and its origin is the string `null` (33 §2).
 */
function parsePublicUrl(text: string): URL {
  const url = new URL(text);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    throw new Error(`publicUrl must be an http: or https: URL: ${text}`);
  }
  return url;
}

/**
 * Builds the listener of an api and its session host, at its start. Opens nothing until `start`.
 *
 * @throws Error when two extensions claim one control type (33 §7), two routes claim one path
 *   (33 §8), or `publicUrl` or an entry of `trustedProxies` is malformed
 */
export function createWsListener(options: WsListenerOptions, deps?: WsListenerDeps): WsListener {
  const { apiId, extensions, clock, log } = options;
  const { host, port: wanted, tls } = options.listen;
  const scheme = tls === undefined ? 'http' : 'https';
  const configured =
    options.publicUrl === undefined ? undefined : parsePublicUrl(options.publicUrl);
  const forwarded = createForwarding(options.trustedProxies ?? [], tls !== undefined);
  const routes = createRoutes(extensions);
  const { sessions, uploads } = createHost(options);
  const maxMessageBytes = options.limits?.maxMessageBytes ?? DEFAULT_LIMITS.maxMessageBytes;
  const instance = `${apiId}-${hostname().replace(/\..*$/, '')}`.slice(0, MAX_INSTANCE_NAME);
  const mdns = deps?.mdns ?? createMdnsAdvertiser(instance, clock, log);

  /** Every TCP connection, so `stop` can cut the ones that do not end. */
  const sockets = new Set<Socket>();
  let server: Server | undefined;
  let withdraw: (() => Promise<void>) | undefined;
  let starting: Promise<number> | undefined;
  let stopping: Promise<void> | undefined;

  const advertise = async (port: number): Promise<void> => {
    try {
      withdraw = await mdns.advertise(port, mdnsTxt(apiId, extensions));
    } catch (error) {
      // the api serves its clients also when nobody can discover it
      log.error('mDNS advertisement failed', error);
    }
  };

  const open = async (): Promise<number> => {
    const created = await createHttpServer(tls);
    created.on('connection', (socket) => {
      sockets.add(socket);
      socket.once('close', () => sockets.delete(socket));
    });
    const port = await listen(created, host, wanted);
    server = created;
    created.on('error', (error) => {
      log.error('listener failed', error);
    });
    // no connection is handled before these: nothing has been awaited since `listening`
    const publicUrl = configured ?? new URL(`${scheme}://${hostname()}:${String(port)}`);
    const shared = { publicUrl, forwarded, clock, log };
    created.on(
      'request',
      createRequestHandler({ ...shared, routes, uploads, maxBodyBytes: maxMessageBytes }),
    );
    created.on(
      'upgrade',
      createUpgradeHandler({
        ...shared,
        host: sessions,
        maxSessions: options.maxSessions ?? DEFAULT_MAX_SESSIONS,
        maxMessageBytes,
      }),
    );
    if (options.mdns !== false) await advertise(port);
    return port;
  };

  const close = async (): Promise<void> => {
    // a failed `start` is its caller's to report
    await starting?.catch(() => undefined);
    try {
      await withdraw?.();
    } catch (error) {
      log.error('mDNS withdrawal failed', error);
    }
    const closed = new Promise<void>((resolve) => {
      if (server === undefined) resolve();
      else
        server.close(() => {
          resolve();
        });
    });
    await sessions.stop();
    const done = new AbortController();
    clock.sleep(STOP_DEADLINE_MS, done.signal).then(
      () => {
        for (const socket of sockets) socket.destroy();
      },
      // aborted: everything closed in time
      () => undefined,
    );
    await closed;
    done.abort();
  };

  return {
    start: () => (starting ??= open()),
    drain: () => Promise.reject(new Error('NotImplemented')),
    stop: () => (stopping ??= close()),
  };
}
