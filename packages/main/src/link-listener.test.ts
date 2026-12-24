import { driverId } from '@kapsle/module-sdk';
import { FakeLogger } from '@kapsle/module-sdk/testing';
import { describe, expect, it, vi } from 'vitest';

import type { LinkEnvelope } from './link-envelope.js';
import type { LinkHello } from './link-hello.js';
import { createLinkListener, type LinkPeer } from './link-listener.js';
import { FakeLinkNet } from './testing/fake-link-net.js';
import { FakeLinkSocket } from './testing/fake-link-socket.js';
import {
  apiHello,
  event,
  flush,
  frameOf,
  frameOfText,
  logged,
  request,
  response,
  written,
} from './testing/link-frame-fixtures.js';

const PATH = '/run/kapsle/links/ext1.sock';
const homeHello: LinkHello = { v: 1, instanceId: driverId('home'), instanceType: 'driver' };

async function listen(net = new FakeLinkNet()) {
  const links: {
    peer: LinkPeer;
    received: LinkEnvelope[];
    onClose: ReturnType<typeof vi.fn<() => void>>;
  }[] = [];
  const log = new FakeLogger();
  const listener = await createLinkListener(
    {
      path: PATH,
      log,
      accept: (peer) => {
        const received: LinkEnvelope[] = [];
        const onClose = vi.fn<() => void>();
        links.push({ peer, received, onClose });
        return { onEnvelope: (envelope) => received.push(envelope), onClose };
      },
    },
    { net },
  );
  return { net, listener, links, log };
}

describe('the listener', () => {
  it('[05 §11] a driver with no dependent listens', async () => {
    const { net, links } = await listen();

    expect(net.calls).toContainEqual({ kind: 'listen', path: PATH });
    expect(net.dial(PATH).closed).toBe(false);
    expect(links).toEqual([]);
  });

  it('[05 §11] one socket serves several connections, each its own link', async () => {
    const { net, links } = await listen();
    const first = net.dial(PATH);
    const second = net.dial(PATH);
    first.receive(frameOf(apiHello));
    second.receive(frameOf(homeHello));
    await flush();

    expect(links).toHaveLength(2);
    expect(links[0]?.peer.send(response)).toBe(true);
    expect(links[1]?.peer.send(event)).toBe(true);
    first.receive(frameOf(request));
    await flush();

    expect(written(first)).toEqual([response]);
    expect(written(second)).toEqual([event]);
    expect(links[0]?.received).toEqual([request]);
    expect(links[1]?.received).toEqual([]);

    links[0]?.peer.close();
    await flush();

    expect(first.closed).toBe(true);
    expect(second.closed).toBe(false);
    expect(links[0]?.peer.send(response)).toBe(false);
    expect(links[0]?.onClose).toHaveBeenCalledTimes(1);
    expect(links[1]?.onClose).not.toHaveBeenCalled();
  });

  it('[05 §11] the hello names each connection; frames after it are delivered', async () => {
    const { net, links } = await listen();
    const api = net.dial(PATH);
    const home = net.dial(PATH);
    await flush();
    expect(links).toEqual([]);

    // The hello and the first envelope may arrive in one chunk.
    api.receive(Buffer.concat([frameOf(apiHello), frameOf(request)]));
    const hello = frameOf(homeHello);
    home.receive(hello.subarray(0, 7));
    home.receive(hello.subarray(7));
    home.receive(frameOf(event));
    await flush();

    expect(links.map((link) => link.peer.hello)).toEqual([apiHello, homeHello]);
    expect(links.map((link) => link.received)).toEqual([[request], [event]]);
  });

  it.each([
    ['a request', request],
    ['a response', response],
    ['an event', event],
  ])(
    '[05 §11] %s as first frame closes the connection, nothing delivered',
    async (_name, envelope) => {
      const { net, links } = await listen();
      const socket = net.dial(PATH);

      // A hello that follows comes too late.
      socket.receive(Buffer.concat([frameOf(envelope), frameOf(apiHello), frameOf(request)]));
      await flush();

      expect(socket.closed).toBe(true);
      expect(links).toEqual([]);
    },
  );

  it.each([
    ['another v', frameOf({ ...apiHello, v: 2 })],
    ['no instanceId', frameOf({ v: 1, instanceType: 'api' })],
    ['an instanceId that is no id', frameOf({ ...apiHello, instanceId: 'a b:c' })],
    ['an instanceId that is no string', frameOf({ ...apiHello, instanceId: 5 })],
    ['no instanceType', frameOf({ v: 1, instanceId: 'ws' })],
    ['an unknown instanceType', frameOf({ ...apiHello, instanceType: 'main' })],
    ['a body that is not JSON', frameOfText('hello')],
  ])('[05 §11] a hello with %s closes the connection', async (_name, frame) => {
    const { net, links } = await listen();
    const socket = net.dial(PATH);

    socket.receive(frame);
    await flush();

    expect(socket.closed).toBe(true);
    expect(links).toEqual([]);
  });

  it('[05 §11] a stale socket path is removed and a new listener binds it', async () => {
    const net = new FakeLinkNet();
    net.leaveSocketFile(PATH);

    const { links } = await listen(net);
    net.dial(PATH).receive(frameOf(apiHello));
    await flush();

    expect(net.calls).toContainEqual({ kind: 'remove', path: PATH });
    expect(links).toHaveLength(1);
  });

  it('[05 §11] closing the listener closes its connections', async () => {
    const { net, listener, links } = await listen();
    const named = net.dial(PATH);
    const unnamed = net.dial(PATH);
    named.receive(frameOf(apiHello));
    await flush();

    await listener.close();
    await flush();

    expect(named.closed).toBe(true);
    expect(unnamed.closed).toBe(true);
    expect(links[0]?.onClose).toHaveBeenCalledTimes(1);
    expect(links[0]?.peer.send(response)).toBe(false);
    expect(() => net.dial(PATH)).toThrow('nothing listens');
  });

  it('[05 §11] a link closed while delivering gets no further frame', async () => {
    const net = new FakeLinkNet();
    const received: LinkEnvelope[] = [];
    await createLinkListener(
      {
        path: PATH,
        log: new FakeLogger(),
        accept: (peer) => ({
          onEnvelope: (envelope) => {
            received.push(envelope);
            peer.close();
          },
          onClose: () => undefined,
        }),
      },
      { net },
    );

    net.dial(PATH).receive(Buffer.concat([apiHello, request, event].map(frameOf)));
    await flush();

    expect(received).toEqual([request]);
  });

  it('[05 §11] a connection that arrives while the listener closes is closed', async () => {
    const net = new FakeLinkNet();
    let arrive: ((socket: FakeLinkSocket) => void) | undefined;
    const accept = vi.fn();
    const listener = await createLinkListener(
      { path: PATH, log: new FakeLogger(), accept },
      {
        net: {
          connect: (path) => net.connect(path),
          remove: (path) => net.remove(path),
          makeDir: (path) => net.makeDir(path),
          listen: (path, onConnection) => {
            arrive = onConnection;
            return net.listen(path, onConnection);
          },
        },
      },
    );

    const closing = listener.close();
    const late = new FakeLinkSocket(PATH);
    arrive?.(late);
    await closing;

    expect(late.closed).toBe(true);
    expect(accept).not.toHaveBeenCalled();
  });
});

/** The entries of a fault that happened five times: it is logged at counts 1, 2 and 4. */
function faults(kind: string, detail?: string) {
  return [1, 2, 4].map((count) => ({
    level: 'warn',
    kind,
    path: PATH,
    count,
    ...(detail === undefined ? {} : { detail }),
  }));
}

describe('the faults of the listener', () => {
  it.each([
    ['bad-hello', 'no hello', (n: number) => frameOf({ secret: `secret-${String(n)}` })],
    ['bad-hello', 'an envelope', (n: number) => frameOf({ ...request, id: `secret-${String(n)}` })],
    ['bad-json', 'not JSON', (n: number) => frameOfText(`{"secret-${String(n)}`)],
  ])('[05 §11] %s: a first frame that is %s is logged', async (kind, _what, bad) => {
    const { net, log } = await listen();

    for (let turn = 0; turn < 5; turn += 1) {
      // What follows the bad frame is not another fault.
      net.dial(PATH).receive(Buffer.concat([bad(turn), frameOf({}), frameOf(request)]));
      await flush();
    }

    expect(logged(log)).toEqual(faults(kind));
    expect(JSON.stringify(log.entries)).not.toContain('secret');
  });

  it.each([
    ['bad-envelope', (n: number) => frameOf({ secret: `secret-${String(n)}` })],
    ['bad-json', (n: number) => frameOfText(`{"secret-${String(n)}`)],
  ])('[05 §11] %s after the hello is logged and counted', async (kind, bad) => {
    const { net, log } = await listen();

    for (let turn = 0; turn < 5; turn += 1) {
      const socket = net.dial(PATH);
      socket.receive(frameOf(apiHello));
      socket.receive(bad(turn));
      await flush();
    }

    expect(logged(log)).toEqual(faults(kind));
    expect(JSON.stringify(log.entries)).not.toContain('secret');
  });

  it.each([
    ['before', []],
    ['after', [apiHello]],
  ])('[05 §11] a connection that breaks %s the hello is logged', async (_when, sent) => {
    const { net, log } = await listen();

    for (let turn = 0; turn < 5; turn += 1) {
      const socket = net.dial(PATH);
      for (const message of sent) socket.receive(frameOf(message));
      await flush();
      socket.drop('read ECONNRESET');
      await flush();
    }

    expect(logged(log)).toEqual(faults('socket-error', 'read ECONNRESET'));
  });

  it('[05 §11] a failed accept is logged, each reason counted by itself', async () => {
    const { net, log } = await listen();

    for (let turn = 0; turn < 5; turn += 1) net.failAccept(PATH, 'accept EMFILE');
    expect(logged(log)).toEqual(faults('accept-failed', 'accept EMFILE'));

    net.failAccept(PATH, 'accept ENFILE');
    expect(logged(log).at(-1)).toMatchObject({ detail: 'accept ENFILE', count: 1 });

    // The same reason of another kind is another fault.
    net.dial(PATH).drop('accept EMFILE');
    await flush();
    expect(logged(log).at(-1)).toMatchObject({ kind: 'socket-error', count: 1 });
  });

  it('[05 §11] no fault is logged for a clean drop or for closing', async () => {
    const { net, listener, links, log } = await listen();
    const dropped = net.dial(PATH);
    const closed = net.dial(PATH);
    const open = net.dial(PATH);
    for (const socket of [dropped, closed, open]) socket.receive(frameOf(apiHello));
    await flush();

    dropped.drop();
    links[1]?.peer.close();
    closed.receive(frameOf(request));
    await listener.close();
    await flush();

    expect(log.entries).toEqual([]);
  });

  it('[05 §11] a link closed while delivering logs no fault for the frames left', async () => {
    const net = new FakeLinkNet();
    const log = new FakeLogger();
    await createLinkListener(
      {
        path: PATH,
        log,
        accept: (peer) => ({
          onEnvelope: () => {
            peer.close();
          },
          onClose: () => undefined,
        }),
      },
      { net },
    );

    net.dial(PATH).receive(Buffer.concat([apiHello, request, event].map(frameOf)));
    await flush();

    expect(log.entries).toEqual([]);
  });
});
