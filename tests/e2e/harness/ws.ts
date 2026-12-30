/** A real `ws-kit` listener with a real HTTP and WebSocket client, for the cases of 33 §13. */
import { execFile } from 'node:child_process';
import { request as httpRequest, type IncomingHttpHeaders } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { createServer } from 'node:net';
import path from 'node:path';
import { promisify } from 'node:util';

import { apiId } from '@kapsle/module-sdk';
import { FakeClock, FakeLogger, FakeMessaging } from '@kapsle/module-sdk/testing';
import {
  createWsListener,
  type HttpRoute,
  type TlsFiles,
  type WsExtension,
  type WsListenerOptions,
} from '@kapsle/ws-kit';
import { onTestFinished } from 'vitest';
import WebSocket, { type ClientOptions } from 'ws';

/** What a test sets; the rest is a plain listener on a free loopback port, with mDNS off. */
export type ListenerSetup = Partial<Omit<WsListenerOptions, 'extensions' | 'clock' | 'log'>> & {
  /** Under the ids `ext0`, `ext1`, …. */
  readonly extensions?: readonly WsExtension[];
  /** Leaves `mdns` out of the options, so the listener's own default holds. */
  readonly defaultMdns?: boolean;
  /** In place of a new one at 0. */
  readonly clock?: FakeClock;
};

export interface Listening {
  readonly port: number;
  readonly clock: FakeClock;
  readonly log: FakeLogger;
  readonly drain: () => Promise<void>;
  /** Stops once: the test may, and so does the end of the test. */
  readonly stop: () => Promise<void>;
}

export async function startListener(setup: ListenerSetup = {}): Promise<Listening> {
  const log = new FakeLogger();
  const { extensions = [], defaultMdns = false, clock = new FakeClock(), ...options } = setup;
  const listener = createWsListener({
    apiId: apiId('ws'),
    kapsleVersion: '1.2.3',
    messaging: new FakeMessaging(clock),
    listen: { host: '127.0.0.1', port: 0 },
    ...(defaultMdns ? {} : { mdns: false }),
    ...options,
    extensions: extensions.map((extension, i) => ({ id: `ext${String(i)}`, extension })),
    clock,
    log,
  });
  const port = await listener.start();
  let stopped: Promise<void> | undefined;
  const stop = (): Promise<void> => (stopped ??= listener.stop());
  onTestFinished(stop);
  return { port, clock, log, drain: () => listener.drain(), stop };
}

/** A new self-signed certificate for 127.0.0.1 and `node.example`, as files in `dir`. */
export async function certificate(dir: string): Promise<TlsFiles> {
  const certFile = path.join(dir, 'cert.pem');
  const keyFile = path.join(dir, 'key.pem');
  await promisify(execFile)('openssl', [
    ...['req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '1'],
    ...['-subj', '/CN=localhost', '-addext', 'subjectAltName=IP:127.0.0.1,DNS:node.example'],
    ...['-keyout', keyFile, '-out', certFile],
  ]);
  return { certFile, keyFile };
}

/** A port that was free a moment ago. */
export async function freePort(): Promise<number> {
  const server = createServer();
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address();
  await new Promise((resolve) => server.close(resolve));
  if (address === null || typeof address === 'string') throw new Error('no port');
  return address.port;
}

/** What arrived, in order, for the test to await. */
export interface Inbox<T> {
  push(item: T): void;
  next(): Promise<T>;
}

function inbox<T>(): Inbox<T> {
  const items: T[] = [];
  const waiting: ((item: T) => void)[] = [];
  return {
    push(item: T): void {
      const next = waiting.shift();
      if (next === undefined) items.push(item);
      else next(item);
    },
    next(): Promise<T> {
      const item = items.shift();
      return item === undefined
        ? new Promise((resolve) => waiting.push(resolve))
        : Promise.resolve(item);
    },
  };
}

export interface Client {
  readonly socket: WebSocket;
  readonly opened: Promise<void>;
  /** The close code. */
  readonly closed: Promise<number>;
  readonly messages: Inbox<unknown>;
  readonly pings: Inbox<'ping'>;
  send(msg: unknown): void;
}

/** A WebSocket client; `url` is `ws://…` or `wss://…`. */
export function client(url: string, options: ClientOptions = {}): Client {
  const socket = new WebSocket(url, options);
  const messages = inbox<unknown>();
  const pings = inbox<'ping'>();
  socket.on('message', (data: Buffer) => {
    messages.push(JSON.parse(data.toString('utf8')));
  });
  socket.on('ping', () => {
    pings.push('ping');
  });
  const opened = new Promise<void>((resolve, reject) => {
    socket.once('open', () => {
      resolve();
    });
    socket.once('error', reject);
  });
  opened.catch(() => undefined);
  const closed = new Promise<number>((resolve) => {
    socket.once('close', (code: number) => {
      resolve(code);
    });
  });
  onTestFinished(() => {
    socket.on('error', () => undefined);
    socket.terminate();
  });
  const send = (msg: unknown): void => {
    socket.send(JSON.stringify(msg));
  };
  return { socket, opened, closed, messages, pings, send };
}

/** A client that has sent its hello and got the server's. */
export async function openSession(
  port: number,
  options: ClientOptions = {},
): Promise<Client & { readonly hello: unknown }> {
  const session = client(`ws://127.0.0.1:${String(port)}/ws`, options);
  await session.opened;
  session.send({ type: 'hello', v: 1 });
  const hello = await session.messages.next();
  return { ...session, hello };
}

/** The HTTP status the upgrade got: 101 when the socket opened. */
export function upgradeStatus(url: string, options: ClientOptions = {}): Promise<number> {
  return new Promise((resolve, reject) => {
    const socket = new WebSocket(url, options);
    socket.once('open', () => {
      resolve(101);
      socket.close();
    });
    socket.once('unexpected-response', (req, res) => {
      resolve(res.statusCode ?? 0);
      req.destroy();
    });
    socket.on('error', reject);
  });
}

/** Sends `echo` messages back, so a test can wait until the server has read all sent before. */
export const echo: WsExtension = {
  messageTypes: ['echo'],
  onMessage(session, msg) {
    session.send(msg);
  },
};

/** Resolves once the server has read everything sent so far; needs {@link echo}. */
export async function roundTrip(session: Client): Promise<void> {
  session.send({ type: 'echo' });
  await session.messages.next();
}

/** An extension that serves `routes`. */
export function serving(...routes: readonly HttpRoute[]): WsExtension {
  return { httpRoutes: () => routes };
}

/** A route that answers `200` with `text`. */
export function textRoute(path: string, text: string, method: 'GET' | 'POST' = 'GET'): HttpRoute {
  return { method, path, handle: () => Promise.resolve(new Response(text)) };
}

export interface HttpCall {
  readonly port: number;
  readonly host?: string;
  readonly method?: string;
  readonly path: string;
  readonly headers?: Readonly<Record<string, string>>;
  readonly body?: string;
  /** Sends the body without `Content-Length`. */
  readonly chunked?: boolean;
  /** Speaks HTTPS and trusts this certificate. */
  readonly ca?: string;
}

export interface HttpAnswer {
  readonly status: number;
  readonly headers: IncomingHttpHeaders;
  readonly body: string;
}

/** One HTTP request. Unlike `fetch`, it sends any `Host` and follows no redirect. */
export function http(call: HttpCall): Promise<HttpAnswer> {
  const { body, chunked = false, ca, host = '127.0.0.1' } = call;
  const length =
    body === undefined || chunked ? {} : { 'content-length': String(Buffer.byteLength(body)) };
  const options = {
    host,
    port: call.port,
    method: call.method ?? 'GET',
    path: call.path,
    headers: { ...length, ...(chunked ? { 'transfer-encoding': 'chunked' } : {}), ...call.headers },
    agent: false,
  } as const;
  return new Promise((resolve, reject) => {
    const req = ca === undefined ? httpRequest(options) : httpsRequest({ ...options, ca });
    req.on('response', (res) => {
      const chunks: Buffer[] = [];
      res.on('data', (chunk: Buffer) => chunks.push(chunk));
      res.on('end', () => {
        resolve({
          status: res.statusCode ?? 0,
          headers: res.headers,
          body: Buffer.concat(chunks).toString('utf8'),
        });
      });
    });
    // After the answer, a server may drop the rest of a body it refused.
    req.on('error', reject);
    req.end(body);
  });
}
