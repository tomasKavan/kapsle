import { connect } from 'node:net';

import { millis } from '@kapsle/module-sdk';
import type { WsExtension } from '@kapsle/ws-kit';
import { expect, onTestFinished } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { browse } from '../harness/mdns.js';
import {
  echo,
  http,
  openSession,
  roundTrip,
  startListener,
  upgradeStatus,
  type Client,
  type ListenerSetup,
} from '../harness/ws.js';

const config = makeConfig({
  id: 'ws-drain',
  title: 'drain of a listener',
  description: 'Requests in flight over WebSocket and HTTP, new ones, mDNS (29 §3, 33 §2.1, §13)',
});

const SLOW = '$ext.ext0.slow';

/** Requests of one kind that the server holds until the test releases them. */
function held() {
  let entered: (() => void) | undefined;
  const reached = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let release: (() => void) | undefined;
  const released = new Promise<void>((resolve) => {
    release = resolve;
  });
  return {
    /** Resolves once a request is held. */
    reached,
    release: () => release?.(),
    wait: (): Promise<void> => {
      entered?.();
      return released;
    },
  };
}

/**
 * A listener with a WebSocket address and an HTTP route that hold their requests, and a route
 * `/quick` that answers at once. `runs` lists the routes that ran.
 */
async function serve(setup: ListenerSetup = {}) {
  const ws = held();
  const web = held();
  const runs: string[] = [];
  const extension: WsExtension = {
    apiAddresses: [{ pattern: SLOW, methods: ['CALL'] }],
    onApiRequest: async () => {
      await ws.wait();
      return 'done';
    },
    httpRoutes: () => [
      {
        method: 'GET',
        path: '/slow',
        handle: async () => {
          runs.push('/slow');
          await web.wait();
          return new Response('done');
        },
      },
      {
        method: 'GET',
        path: '/quick',
        handle: () => {
          runs.push('/quick');
          return Promise.resolve(new Response('quick'));
        },
      },
    ],
  };
  const listener = await startListener({ ...setup, extensions: [extension, echo] });
  // runs before the listener's stop, which would wait for them on the fake clock
  onTestFinished(() => {
    ws.release();
    web.release();
  });
  return { ...listener, ws, web, runs };
}

/** `drain()`, and whether it has resolved. */
function draining(drain: () => Promise<void>) {
  let done = false;
  const promise = drain().then(() => {
    done = true;
  });
  // the test awaits it later
  promise.catch(() => undefined);
  return {
    get done() {
      return done;
    },
    promise,
  };
}

function callSlow(session: Client): void {
  session.send({ id: '1', address: SLOW, method: 'CALL', timeoutMs: 10_000 });
}

const answer = { re: '1', ok: true, body: 'done' };

/** A request head without the empty line that ends it. */
const head = (path: string, headers: readonly string[] = []): string =>
  [`GET ${path} HTTP/1.1`, 'Host: 127.0.0.1', ...headers, ''].join('\r\n');

/**
 * A TCP connection that stays open over `drain`: it has had the answer of one request and has sent
 * the head of the next one but for its last line. Both go in one write, so the server has read the
 * second head once it answers the first.
 */
async function halfSent(port: number, path: string, headers: readonly string[] = []) {
  const socket = connect(port, '127.0.0.1');
  onTestFinished(() => {
    socket.destroy();
  });
  let text = '';
  let closed = false;
  let check = (): void => undefined;
  socket.on('data', (chunk: Buffer) => {
    text += chunk.toString('utf8');
    check();
  });
  socket.on('error', () => undefined);
  socket.on('close', () => {
    closed = true;
    check();
  });
  /** Resolves once `found` is true of what has arrived. */
  const until = (found: () => boolean): Promise<void> =>
    new Promise((resolve, reject) => {
      check = () => {
        if (found()) resolve();
        else if (closed) reject(new Error(`the connection closed after: ${text}`));
      };
      check();
    });

  socket.write(`${head('/quick')}\r\n${head(path, headers)}`);
  await until(() => text.endsWith('quick'));
  const first = text.length;
  return {
    /** Ends the second head; resolves with the head and body of its answer. */
    async finish(): Promise<{ readonly head: string; readonly body: string }> {
      socket.write('\r\n');
      await until(() => text.slice(first).includes('\r\n\r\n'));
      const [got = '', body = ''] = text.slice(first).split('\r\n\r\n');
      return { head: got.toLowerCase(), body };
    },
  };
}

e2e(config, (test) => {
  test('[33 §13] in flight: a new connection is refused, the open session is answered, then 1001', async () => {
    const api = await serve();
    const session = await openSession(api.port);
    callSlow(session);
    await api.ws.reached;

    const drain = draining(api.drain);

    await expect(upgradeStatus(`ws://127.0.0.1:${String(api.port)}/ws`)).rejects.toThrow(
      'ECONNREFUSED',
    );
    await roundTrip(session);
    expect(drain.done).toBe(false);
    api.ws.release();
    expect(await session.messages.next()).toEqual(answer);
    await drain.promise;

    await api.stop();
    expect(await session.closed).toBe(1001);
  });

  test('[33 §13] mDNS is withdrawn at drain, before stop', async () => {
    const browser = browse();
    const api = await serve({ mdns: true });
    await browser.up(api.port);
    const gone = browser.down(api.port);

    await api.drain();

    await expect(gone).resolves.toMatchObject({ port: api.port });
  });

  test('[33 §13] an HTTP request in flight is answered before drain resolves', async () => {
    const api = await serve();
    const session = await openSession(api.port);
    const call = http({ port: api.port, path: '/slow' });
    await api.web.reached;

    const drain = draining(api.drain);
    await roundTrip(session);
    expect(drain.done).toBe(false);
    api.web.release();

    await expect(call).resolves.toMatchObject({ status: 200, body: 'done' });
    await drain.promise;
  });

  test('[33 §2.1] a new HTTP request on a connection still open → 503, empty body', async () => {
    const api = await serve();
    const connection = await halfSent(api.port, '/slow');
    await api.drain();

    const got = await connection.finish();

    expect(got.head).toMatch(/^http\/1\.1 503 /);
    expect(got.head).toContain('content-length: 0');
    expect(got.body).toBe('');
    expect(api.runs).toEqual(['/quick']);
  });

  test('[33 §2.1] an upgrade on a connection still open → 503, empty body', async () => {
    const api = await serve();
    const connection = await halfSent(api.port, '/ws', [
      'Connection: Upgrade',
      'Upgrade: websocket',
      'Sec-WebSocket-Version: 13',
      'Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==',
    ]);
    await api.drain();

    const got = await connection.finish();

    expect(got.head).toMatch(/^http\/1\.1 503 /);
    expect(got.head).toContain('content-length: 0');
    expect(got.body).toBe('');
  });

  test('[33 §2.1] an HTTP request never answered → drain resolves at 2 s; stop closes it', async () => {
    const api = await serve();
    const session = await openSession(api.port);
    const dropped = expect(http({ port: api.port, path: '/slow' })).rejects.toThrow();
    // the test awaits it later
    dropped.catch(() => undefined);
    await api.web.reached;

    const drain = draining(api.drain);
    await roundTrip(session);
    await api.clock.advance(millis(1999));
    expect(drain.done).toBe(false);
    await api.clock.advance(millis(1));
    await drain.promise;

    const stopped = api.stop();
    await session.closed;
    // the listener's own time for a socket that does not end
    await api.clock.advance(millis(1000));
    await dropped;
    await stopped;
  });

  test('[33 §2.1] WebSocket and HTTP in flight share one 2 s', async () => {
    const api = await serve();
    const session = await openSession(api.port);
    callSlow(session);
    http({ port: api.port, path: '/slow' }).catch(() => undefined);
    await Promise.all([api.ws.reached, api.web.reached]);

    const drain = draining(api.drain);
    await roundTrip(session);
    await api.clock.advance(millis(1999));
    expect(drain.done).toBe(false);
    await api.clock.advance(millis(1));
    await drain.promise;
  });
});
