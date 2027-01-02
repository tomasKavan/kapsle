import { readFile } from 'node:fs/promises';
import { createServer } from 'node:net';
import { hostname } from 'node:os';

import { millis } from '@kapsle/module-sdk';
import type { Session, WsExtension } from '@kapsle/ws-kit';
import { expect } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import {
  certificate,
  client,
  echo,
  freePort,
  openSession,
  roundTrip,
  startListener,
  upgradeStatus,
} from '../harness/ws.js';

const config = makeConfig({
  id: 'ws-upgrade',
  title: 'the WebSocket of a listener',
  description: 'Origin, hello, frames, keepalive, session limit and stop (33 §2, §11; 29 §3)',
});

const PING_MS = millis(30_000);

const wsUrl = (port: number): string => `ws://127.0.0.1:${String(port)}/ws`;

const serverHello: unknown = expect.objectContaining({
  type: 'hello',
  v: 1,
  apiId: 'ws',
  kapsleVersion: '1.2.3',
});

/** An extension that reports the sessions it got and lost. */
function watcher() {
  const sessions: Session[] = [];
  let lost: (session: Session) => void = () => undefined;
  const closed = new Promise<Session>((resolve) => {
    lost = resolve;
  });
  const extension: WsExtension = {
    onConnection: (session) => {
      sessions.push(session);
      return Promise.resolve();
    },
    onClose: (session) => {
      lost(session);
    },
  };
  return { extension, sessions, closed };
}

e2e(config, (test) => {
  test('[33 §2] with publicUrl an upgrade with any Origin, or none, is accepted', async () => {
    const { port } = await startListener({ publicUrl: 'https://byt3.t86.cz:8401/kapsle/' });

    for (const origin of [
      'https://byt3.t86.cz:8401',
      'http://byt3.t86.cz:8401',
      'https://byt3.t86.cz:9000',
      'https://byt3.t86.cz',
      'http://other.example',
      'null',
    ]) {
      expect(await upgradeStatus(wsUrl(port), { origin }), origin).toBe(101);
    }
    expect(await upgradeStatus(wsUrl(port))).toBe(101);
  });

  test('[33 §2] without publicUrl an upgrade with any Origin, or none, is accepted', async () => {
    const { port } = await startListener();

    for (const origin of [
      `http://${hostname()}:${String(port)}`,
      `https://${hostname()}:${String(port)}`,
      // the address the client used
      `http://127.0.0.1:${String(port)}`,
      'http://other.example',
      'null',
    ]) {
      expect(await upgradeStatus(wsUrl(port), { origin }), origin).toBe(101);
    }
    expect(await upgradeStatus(wsUrl(port))).toBe(101);
  });

  test('[33 §2] with TLS and without publicUrl any Origin is accepted', async ({ ctx }) => {
    const tls = await certificate(ctx.dir);
    const { port } = await startListener({ listen: { host: '127.0.0.1', port: 0, tls } });
    const ca = await readFile(tls.certFile, 'utf8');

    for (const origin of [
      `https://${hostname()}:${String(port)}`,
      `http://${hostname()}:${String(port)}`,
      'http://other.example',
    ]) {
      const status = await upgradeStatus(`wss://127.0.0.1:${String(port)}/ws`, { ca, origin });
      expect(status, origin).toBe(101);
    }
  });

  test('[33 §2] an extension finds the Origin in session.upgrade.headers, as sent', async () => {
    const watch = watcher();
    const { port } = await startListener({
      publicUrl: 'https://byt3.t86.cz:8401',
      extensions: [watch.extension],
    });

    await openSession(port);
    await openSession(port, { origin: 'https://byt3.t86.cz:8401' });
    await openSession(port, { origin: 'http://other.example' });

    expect(watch.sessions).toHaveLength(3);
    expect(watch.sessions[0]?.upgrade.headers).not.toHaveProperty('origin');
    expect(watch.sessions[1]?.upgrade.headers['origin']).toBe('https://byt3.t86.cz:8401');
    expect(watch.sessions[2]?.upgrade.headers['origin']).toBe('http://other.example');
  });

  test('[33 §13] a hello completes with a foreign Origin and without publicUrl', async () => {
    const { port } = await startListener();

    const session = await openSession(port, { origin: 'http://other.example' });

    expect(session.hello).toEqual(serverHello);
  });

  test('[33 §13] a hello completes over a real socket', async () => {
    const { port } = await startListener();

    const session = await openSession(port);

    expect(session.hello).toEqual(serverHello);
  });

  test("[33 §7] the session holds the upgrade's ip and headers; extension messages pass", async () => {
    const watch = watcher();
    const { port } = await startListener({ extensions: [watch.extension, echo] });

    const session = await openSession(port, { headers: { 'X-Kapsle-Test': 'from-the-client' } });
    session.send({ type: 'echo', text: 'Kotelna 21 °C' });

    expect(await session.messages.next()).toEqual({ type: 'echo', text: 'Kotelna 21 °C' });
    expect(watch.sessions[0]?.upgrade.ip).toBe('127.0.0.1');
    expect(watch.sessions[0]?.upgrade.headers['x-kapsle-test']).toBe('from-the-client');
  });

  test('[33 §2] a binary frame closes with 1003', async () => {
    const { port } = await startListener();
    const session = await openSession(port);

    session.socket.send(Buffer.from('{"type":"echo"}'), { binary: true });

    expect(await session.closed).toBe(1003);
  });

  test('[33 §11] a message above maxMessageBytes closes with 1009', async () => {
    const { port } = await startListener({
      limits: { maxMessageBytes: 1024 },
      extensions: [echo],
    });
    const session = await openSession(port);
    const sized = (bytes: number) => {
      const free = bytes - JSON.stringify({ type: 'echo', pad: '' }).length;
      return { type: 'echo', pad: 'a'.repeat(free) };
    };

    session.send(sized(1024));
    expect(await session.messages.next()).toEqual(sized(1024));

    session.send(sized(1025));
    expect(await session.closed).toBe(1009);
  });

  test('[29 §3] stop closes the sessions with 1001 and frees the port', async () => {
    // not one of the OS: it could give it away before `next` listens
    const port = await freePort();
    const { stop } = await startListener({ listen: { host: '127.0.0.1', port } });
    const open = await openSession(port);
    const silent = client(wsUrl(port));
    await silent.opened;

    await stop();

    expect(await open.closed).toBe(1001);
    expect(await silent.closed).toBe(1001);
    await expect(upgradeStatus(wsUrl(port))).rejects.toThrow('ECONNREFUSED');
    const next = createServer();
    await new Promise<void>((resolve, reject) => {
      next.once('error', reject);
      next.listen(port, '127.0.0.1', resolve);
    });
    await new Promise((resolve) => next.close(resolve));
  });

  test('[33 §11] a ping goes out every 30 s and a client that pongs stays connected', async () => {
    const { port, clock } = await startListener({ extensions: [echo] });
    const session = await openSession(port);
    let pings = 0;
    session.socket.on('ping', () => {
      pings += 1;
    });

    for (let round = 1; round <= 4; round += 1) {
      await clock.advance(millis(PING_MS - 1));
      await roundTrip(session);
      expect(pings).toBe(round - 1);

      await clock.advance(millis(1));
      await session.pings.next();
      // The pong went out before this message, so the server has it.
      await roundTrip(session);
    }
    expect(session.socket.readyState).toBe(session.socket.OPEN);
  });

  test('[33 §11] no pong within 30 s ends the connection and the extensions get onClose', async () => {
    const watch = watcher();
    const { port, clock } = await startListener({ extensions: [watch.extension, echo] });
    const session = await openSession(port, { autoPong: false });

    await clock.advance(PING_MS);
    await session.pings.next();
    await clock.advance(millis(PING_MS - 1));
    await roundTrip(session);
    await clock.advance(millis(1));

    await session.closed;
    expect(await watch.closed).toBe(watch.sessions[0]);
  });

  test("[33 §11] a client's ping is answered", async () => {
    const { port } = await startListener();
    const session = await openSession(port);
    const pong = new Promise<string>((resolve) => {
      session.socket.once('pong', (data: Buffer) => {
        resolve(data.toString('utf8'));
      });
    });

    session.socket.ping('are you there');

    expect(await pong).toBe('are you there');
  });

  test('[33 §11] above 64 sessions by default the upgrade gets 503', async () => {
    const { port } = await startListener();
    const sessions = Array.from({ length: 64 }, () => client(wsUrl(port)));
    await Promise.all(sessions.map((session) => session.opened));

    expect(await upgradeStatus(wsUrl(port))).toBe(503);
  });

  test('[33 §11] above maxSessions the upgrade gets 503; a closed session frees a slot', async () => {
    const watch = watcher();
    const { port } = await startListener({ maxSessions: 2, extensions: [watch.extension] });
    const first = await openSession(port);
    // A socket that has sent no hello takes a slot too.
    await client(wsUrl(port)).opened;

    expect(await upgradeStatus(wsUrl(port))).toBe(503);

    first.socket.close();
    await watch.closed;
    expect(await upgradeStatus(wsUrl(port))).toBe(101);
  });
});
