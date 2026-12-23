import { millis } from '@kapsle/module-sdk';
import { FakeClock } from '@kapsle/module-sdk/testing';
import { describe, expect, it, vi } from 'vitest';

import { connectLink, type LinkConnector } from './link-connector.js';
import type { LinkEnvelope } from './link-envelope.js';
import type { LinkNet } from './link-net.js';
import { FakeLinkNet } from './testing/fake-link-net.js';
import {
  apiHello,
  event,
  frameOf,
  notEnvelopes,
  request,
  response,
  written,
} from './testing/link-frame-fixtures.js';

const PATH = '/run/kapsle/links/ext1.sock';
/** Far above any sensible ceiling of the retry delay. */
const LONG = millis(10 * 60_000);

function world() {
  const net = new FakeLinkNet();
  const clock = new FakeClock();
  const onUp = vi.fn<() => void>();
  const onDown = vi.fn<() => void>();
  const onEnvelope = vi.fn<(envelope: LinkEnvelope) => void>();
  const connect = (deps: LinkNet = net): LinkConnector =>
    connectLink({ path: PATH, hello: apiHello, clock, onUp, onDown, onEnvelope }, { net: deps });
  /** Runs what is pending without moving the clock. */
  const flush = () => clock.advance(millis(0));
  const connects = () => net.calls.filter((call) => call.kind === 'connect').length;
  return { net, clock, onUp, onDown, onEnvelope, connect, flush, connects };
}

describe('the connecting side', () => {
  it('[05 §11] the hello {v, instanceId, instanceType} is the first frame', async () => {
    const { net, onUp, connect, flush } = world();
    net.serve(PATH);
    // What is sent from `onUp` on follows the hello.
    onUp.mockImplementation(() => link.send(request));

    const link: LinkConnector = connect();
    await flush();

    expect(net.calls).toContainEqual({ kind: 'connect', path: PATH });
    expect(onUp).toHaveBeenCalledTimes(1);
    expect(written(net.sockets[0])).toEqual([apiHello, request]);
    link.close();
  });

  it('[05 §11] after a reconnect the hello is first again', async () => {
    const { net, clock, onUp, connect, flush } = world();
    net.serve(PATH);
    onUp.mockImplementation(() => link.send(request));
    const link: LinkConnector = connect();
    await flush();

    net.sockets[0]?.drop();
    await clock.advance(LONG);

    expect(net.sockets).toHaveLength(2);
    expect(written(net.sockets[1])).toEqual([apiHello, request]);
    link.close();
  });

  it('[05 §11] with no listener yet, it is retried until it is there', async () => {
    const { net, clock, onUp, onDown, connect, connects } = world();
    const link = connect();
    await clock.advance(LONG);
    expect(connects()).toBeGreaterThan(2);
    expect(onUp).not.toHaveBeenCalled();
    expect(onDown).not.toHaveBeenCalled();

    net.serve(PATH);
    await clock.advance(LONG);

    expect(onUp).toHaveBeenCalledTimes(1);
    expect(net.sockets).toHaveLength(1);
    expect(written(net.sockets[0])).toEqual([apiHello]);
    link.close();
  });

  it('[05 §11] a dropped connection is retried', async () => {
    const { net, clock, onUp, onEnvelope, connect, flush } = world();
    net.serve(PATH);
    const link = connect();
    await flush();

    // The listener goes away, and comes back only later.
    net.shutdown(PATH);
    await clock.advance(LONG);
    net.serve(PATH);
    await clock.advance(LONG);

    expect(onUp).toHaveBeenCalledTimes(2);
    expect(net.sockets).toHaveLength(2);
    net.sockets[1]?.receive(Buffer.concat([frameOf(response), frameOf(event)]));
    await flush();
    expect(onEnvelope.mock.calls).toEqual([[response], [event]]);
    expect(link.send(request)).toBe(true);
    link.close();
  });

  it.each(notEnvelopes)(
    '[05 §11] a frame that is no envelope (%s) drops the connection, which is retried',
    async (_name, body) => {
      const { net, clock, onDown, onEnvelope, connect, flush } = world();
      net.serve(PATH);
      const link = connect();
      await flush();

      net.sockets[0]?.receive(frameOf(body));
      await flush();

      expect(net.sockets[0]?.closed).toBe(true);
      expect(onDown).toHaveBeenCalledTimes(1);
      expect(onEnvelope).not.toHaveBeenCalled();

      await clock.advance(LONG);
      expect(net.sockets).toHaveLength(2);
      link.close();
    },
  );

  it('[05 §11] no retry until the Clock moves; delays do not shrink', async () => {
    const { net, clock, connect, flush } = world();
    const tries: number[] = [];
    const recording: LinkNet = {
      connect: (path) => {
        tries.push(clock.now());
        return net.connect(path);
      },
      listen: (path, onConnection) => net.listen(path, onConnection),
      remove: (path) => net.remove(path),
      makeDir: (path) => net.makeDir(path),
    };

    const link = connect(recording);
    for (let turn = 0; turn < 10; turn += 1) await flush();
    expect(tries).toHaveLength(1);

    const STEP = 10;
    for (let step = 0; step < 12_000; step += 1) await clock.advance(millis(STEP));
    link.close();

    const delays = tries.slice(1).map((at, i) => at - (tries[i] ?? 0));
    expect(delays.length).toBeGreaterThan(3);
    expect(delays.every((delay) => delay > 0)).toBe(true);
    delays.slice(1).forEach((delay, i) => {
      // A delay is seen to within one step of the clock.
      expect(delay).toBeGreaterThanOrEqual((delays[i] ?? 0) - STEP);
    });
    expect(delays.at(-1)).toBeGreaterThan(delays[0] ?? 0);
  });

  it('[05 §11] connection up and down are reported', async () => {
    const { net, clock, onUp, onDown, connect, flush } = world();
    const link = connect();
    await flush();
    // Down: nothing is sent, and nothing is queued for later.
    expect(link.send(request)).toBe(false);

    net.serve(PATH);
    await clock.advance(LONG);
    expect(onUp).toHaveBeenCalledTimes(1);
    expect(onDown).not.toHaveBeenCalled();
    expect(written(net.sockets[0])).toEqual([apiHello]);

    net.shutdown(PATH);
    await flush();
    expect(onDown).toHaveBeenCalledTimes(1);
    expect(link.send(request)).toBe(false);
    link.close();
  });

  it('[05 §11] closed while waiting to retry: no more retries, no sleep left', async () => {
    const { net, clock, onUp, connect, flush, connects } = world();
    const link = connect();
    await clock.advance(millis(60_000));

    link.close();
    await flush();
    const before = connects();
    net.serve(PATH);
    await clock.advance(LONG);

    expect(connects()).toBe(before);
    expect(clock.pending).toBe(0);
    expect(onUp).not.toHaveBeenCalled();
  });

  it('[05 §11] closed while up: the connection ends, and no callback is called', async () => {
    const { net, clock, onDown, connect, flush, connects } = world();
    net.serve(PATH);
    const link = connect();
    await flush();

    link.close();
    await clock.advance(LONG);

    expect(net.sockets[0]?.closed).toBe(true);
    expect(link.send(request)).toBe(false);
    expect(connects()).toBe(1);
    expect(clock.pending).toBe(0);
    expect(onDown).not.toHaveBeenCalled();
  });

  it('[05 §11] closed while delivering: no further frame is delivered', async () => {
    const { net, onEnvelope, connect, flush } = world();
    net.serve(PATH);
    const link = connect();
    onEnvelope.mockImplementation(() => {
      link.close();
    });
    await flush();

    net.sockets[0]?.receive(Buffer.concat([frameOf(response), frameOf(event)]));
    await flush();

    expect(onEnvelope.mock.calls).toEqual([[response]]);
  });

  it('[05 §11] closed while connecting: the connection that arrives is closed', async () => {
    const { net, clock, onUp, onDown, connect } = world();
    net.serve(PATH);

    connect().close();
    await clock.advance(LONG);

    expect(net.sockets.every((socket) => socket.closed)).toBe(true);
    expect(clock.pending).toBe(0);
    expect(onUp).not.toHaveBeenCalled();
    expect(onDown).not.toHaveBeenCalled();
  });
});
