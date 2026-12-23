import { driverId } from '@kapsle/module-sdk';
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
  const listener = await createLinkListener(
    {
      path: PATH,
      accept: (peer) => {
        const received: LinkEnvelope[] = [];
        const onClose = vi.fn<() => void>();
        links.push({ peer, received, onClose });
        return { onEnvelope: (envelope) => received.push(envelope), onClose };
      },
    },
    { net },
  );
  return { net, listener, links };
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
      { path: PATH, accept },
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
