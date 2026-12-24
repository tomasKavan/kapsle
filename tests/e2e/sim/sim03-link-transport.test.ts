import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdir, stat } from 'node:fs/promises';
import { createServer, type Socket } from 'node:net';
import path from 'node:path';
import {
  connectLink,
  createLinkListener,
  linkSocketPath,
  prepareRuntimeDir,
  type LinkConnector,
  type LinkEnvelope,
  type LinkListener,
  type LinkPeer,
} from '@kapsle/main';
import { address, driverId, messageId, millis, seq, SystemClock, tail } from '@kapsle/module-sdk';
import { FakeLogger } from '@kapsle/module-sdk/testing';
import { expect, onTestFinished } from 'vitest';

import type { E2eContext } from '../harness/context.js';
import { e2e, makeConfig } from '../harness/define.js';

const config = makeConfig({
  id: 'link-transport',
  title: 'a link over a real Unix socket',
  description: 'Both ends of the socket transport, joined (05 §11)',
});

const EXT1 = driverId('ext1');
const hello = { v: 1, instanceId: driverId('ws'), instanceType: 'api' } as const;
const target = address(EXT1, tail('di', '01'));

const request: LinkEnvelope = {
  v: 1,
  id: messageId('m1'),
  address: target,
  method: 'GET',
  deadline: millis(5_000),
  origin: { instanceId: driverId('ws'), instanceType: 'api' },
};
const response: LinkEnvelope = {
  v: 1,
  id: messageId('m2'),
  re: messageId('m1'),
  ok: true,
  body: 'Kotelna 21 °C',
};
const event: LinkEnvelope = { v: 1, from: EXT1, address: target, seq: seq(1), value: true };

/** What one end reports, in order, for the test to await. */
function inbox<T>() {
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

async function socketPath(ctx: E2eContext): Promise<string> {
  const dir = await prepareRuntimeDir({ mode: 'user', override: ctx.env.KAPSLE_RUNTIME_DIR });
  if (!dir.ok) throw new Error(dir.kind);
  return linkSocketPath(dir.path, EXT1);
}

/** The driver's end. */
async function listen(file: string) {
  const peers = inbox<LinkPeer>();
  const received = inbox<LinkEnvelope>();
  const listener: LinkListener = await createLinkListener({
    path: file,
    log: new FakeLogger(),
    accept: (peer) => {
      peers.push(peer);
      return {
        onEnvelope: (envelope) => {
          received.push(envelope);
        },
        onClose: () => undefined,
      };
    },
  });
  let closed: Promise<void> | undefined;
  /** Closes once: the test may, and so does the end of the test. */
  const close = () => (closed ??= listener.close());
  onTestFinished(close);
  return { close, peers, received };
}

/** The dependent's end. It sends `request` each time the link comes up. */
function connect(file: string) {
  const ups = inbox<'up'>();
  const downs = inbox<'down'>();
  const received = inbox<LinkEnvelope>();
  const log = new FakeLogger();
  const link: LinkConnector = connectLink({
    path: file,
    log,
    hello,
    clock: new SystemClock(),
    onUp: () => {
      link.send(request);
      ups.push('up');
    },
    onDown: () => {
      downs.push('down');
    },
    onEnvelope: (envelope) => {
      received.push(envelope);
    },
  });
  onTestFinished(() => {
    link.close();
  });
  return { link, ups, downs, received, log };
}

e2e(config, (test) => {
  test('[05 §13] a Request, a Response and an Event round trip', async ({ ctx }) => {
    const file = await socketPath(ctx);
    const driver = await listen(file);
    const api = connect(file);

    const peer = await driver.peers.next();
    expect(peer.hello).toEqual(hello);
    expect(await driver.received.next()).toEqual(request);

    expect(peer.send(response)).toBe(true);
    expect(peer.send(event)).toBe(true);
    expect(await api.received.next()).toEqual(response);
    expect(await api.received.next()).toEqual(event);
  });

  test('[05 §13] links/<driverId>.sock is bound, also with no dependent', async ({ ctx }) => {
    const file = await socketPath(ctx);
    await listen(file);

    expect(file).toBe(path.join(ctx.env.KAPSLE_RUNTIME_DIR, 'links', 'ext1.sock'));
    expect((await stat(file)).isSocket()).toBe(true);
  });

  test('[05 §13] after the listener restarts, the link reconnects, hello first', async ({
    ctx,
  }) => {
    const file = await socketPath(ctx);
    const first = await listen(file);
    const api = connect(file);
    await api.ups.next();
    await first.received.next();

    await first.close();
    await api.downs.next();
    const second = await listen(file);

    // A connection whose first frame is not the hello is closed, so this peer means hello first.
    const peer = await second.peers.next();
    expect(peer.hello).toEqual(hello);
    expect(await second.received.next()).toEqual(request);
    await api.ups.next();
    expect(peer.send(event)).toBe(true);
    expect(await api.received.next()).toEqual(event);
  });

  test('[05 §13] a socket file left behind is removed and bound again', async ({ ctx }) => {
    const file = await socketPath(ctx);
    await mkdir(path.dirname(file), { mode: 0o700 });
    // A process that is killed while it listens leaves its socket file.
    const script = `require('node:net').createServer()
      .listen(process.argv[1], () => process.stdout.write('up'))`;
    const child = spawn(process.execPath, ['-e', script, file], {
      stdio: ['ignore', 'pipe', 'inherit'],
    });
    onTestFinished(() => {
      child.kill('SIGKILL');
    });
    await once(child.stdout, 'data');
    const exited = once(child, 'exit');
    child.kill('SIGKILL');
    await exited;
    expect((await stat(file)).isSocket()).toBe(true);

    const driver = await listen(file);
    connect(file);

    expect((await driver.peers.next()).hello).toEqual(hello);
  });

  test('[05 §11] a connect with no socket there is logged with its reason', async ({ ctx }) => {
    const file = await socketPath(ctx);
    // The first try is made at once, before there is a listener.
    const api = connect(file);
    await listen(file);
    await api.ups.next();

    expect(api.log.entries[0]).toMatchObject({
      level: 'warn',
      fields: { kind: 'connect-failed', path: file, count: 1 },
    });
    expect(api.log.entries[0]?.fields.detail).toContain('ENOENT');
  });

  test('[05 §11] a connection that breaks is logged with its reason', async ({ ctx }) => {
    const file = await socketPath(ctx);
    await mkdir(path.dirname(file), { mode: 0o700 });
    // A peer that never reads: closing it with the hello unread resets the connection.
    const accepted = inbox<Socket>();
    const server = createServer({ pauseOnConnect: true }, (socket) => {
      accepted.push(socket);
    });
    await new Promise<void>((resolve) => server.listen(file, resolve));
    onTestFinished(() => {
      server.close();
    });
    const api = connect(file);
    await api.ups.next();

    (await accepted.next()).destroy();
    await api.downs.next();

    const broken = api.log.entries.find((entry) => entry.fields.kind === 'socket-error');
    expect(broken).toMatchObject({ level: 'warn', fields: { path: file, count: 1 } });
    expect(broken?.fields.detail).toContain('ECONNRESET');
  });
});
