import { millis } from '@kapsle/module-sdk';
import { FakeClock, FakeLogger } from '@kapsle/module-sdk/testing';
import { describe, expect, it, vi } from 'vitest';

import { connectLink, type LinkConnector } from './link-connector.js';
import type { LinkEnvelope } from './link-envelope.js';
import type { LinkNet } from './link-net.js';
import { FakeLinkNet } from './testing/fake-link-net.js';
import {
  apiHello,
  event,
  frameOf,
  frameOfText,
  logged,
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
  const log = new FakeLogger();
  const onUp = vi.fn<() => void>();
  const onDown = vi.fn<() => void>();
  const onEnvelope = vi.fn<(envelope: LinkEnvelope) => void>();
  const connect = (deps: LinkNet = net): LinkConnector =>
    connectLink(
      { path: PATH, hello: apiHello, clock, log, onUp, onDown, onEnvelope },
      { net: deps },
    );
  /** Runs what is pending without moving the clock. */
  const flush = () => clock.advance(millis(0));
  const connects = () => net.calls.filter((call) => call.kind === 'connect').length;
  /** Moves the clock until the next try to connect, and says how far it moved. */
  const untilConnect = async (): Promise<number> => {
    const tries = connects();
    const from = clock.now();
    while (connects() === tries) {
      if (clock.now() - from > LONG) throw new Error('no further try to connect');
      await clock.advance(millis(10));
    }
    return clock.now() - from;
  };
  /** The connection that is up breaks; says how long the next try takes. */
  const dropAndWait = async (error?: string): Promise<number> => {
    net.sockets.at(-1)?.drop(error);
    await flush();
    return untilConnect();
  };
  const spies = { onUp, onDown, onEnvelope };
  const steps = { connect, flush, connects, untilConnect, dropAndWait };
  return { net, clock, log, ...spies, ...steps };
}

/** The counts at which a fault is logged, when it happened `times` times. */
function loggedCounts(times: number): number[] {
  const counts: number[] = [];
  for (let count = 1; count <= times; count *= 2) counts.push(count);
  return counts;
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

describe('the backoff of the connecting side', () => {
  it.each([
    ['dropped by the listener', undefined],
    ['that sends a frame that is no envelope', frameOf({})],
    ['that sends a body that is not JSON', frameOfText('{')],
  ])('[05 §11] the delay grows for a connection %s right away', async (_name, frame) => {
    const { net, connect, flush, untilConnect } = world();
    net.serve(PATH);
    const link = connect();
    await flush();

    const delays: number[] = [];
    for (let turn = 0; turn < 5; turn += 1) {
      if (frame === undefined) net.sockets.at(-1)?.drop();
      else net.sockets.at(-1)?.receive(frame);
      await flush();
      delays.push(await untilConnect());
    }
    link.close();

    expect(delays).toEqual([...delays].sort((a, b) => a - b));
    expect(delays.at(-1)).toBeGreaterThan(delays[0] ?? 0);
  });

  it('[05 §11] a quiet connection that stayed up 5 s starts the delay again', async () => {
    const { net, clock, connect, flush, dropAndWait } = world();
    net.serve(PATH);
    const link = connect();
    await flush();
    const first = await dropAndWait();
    for (let turn = 0; turn < 3; turn += 1) await dropAndWait();

    await clock.advance(millis(5_000));

    expect(await dropAndWait()).toBe(first);
    link.close();
  });

  it('[05 §11] a connection up for less than 5 s lets the delay keep growing', async () => {
    const { net, clock, connect, flush, dropAndWait } = world();
    net.serve(PATH);
    const link = connect();
    await flush();
    const first = await dropAndWait();
    await dropAndWait();
    const before = await dropAndWait();

    await clock.advance(millis(4_990));
    const after = await dropAndWait();

    expect(after).toBeGreaterThanOrEqual(before);
    expect(after).toBeGreaterThan(first);
    link.close();
  });
});

describe('the faults of the connecting side', () => {
  it('[05 §11] a failed connect is logged with its reason, at counts 1, 2, 4, 8', async () => {
    const { net, clock, log, connect, connects } = world();
    net.refuse(PATH, 'connect EACCES');
    const link = connect();
    for (let turn = 0; turn < 12; turn += 1) await clock.advance(millis(5_000));
    link.close();

    expect(connects()).toBeGreaterThanOrEqual(8);
    expect(logged(log)).toEqual(
      loggedCounts(connects()).map((count) => ({
        level: 'warn',
        kind: 'connect-failed',
        path: PATH,
        count,
        detail: 'connect EACCES',
      })),
    );
  });

  it('[05 §11] each reason is counted by itself, for as long as the link lives', async () => {
    const { net, log, connect, flush, untilConnect } = world();
    net.refuse(PATH, 'EACCES');
    const link = connect();
    await flush();
    await untilConnect();

    net.refuse(PATH, 'ECONNREFUSED');
    await untilConnect();
    // A connection in between does not start the count again.
    net.serve(PATH);
    await untilConnect();
    net.refuse(PATH, 'EACCES');
    net.sockets[0]?.drop();
    await flush();
    await untilConnect();
    await untilConnect();
    link.close();

    expect(logged(log).map(({ detail, count }) => [detail, count])).toEqual([
      ['EACCES', 1],
      ['EACCES', 2],
      ['ECONNREFUSED', 1],
      // The third EACCES is not logged.
      ['EACCES', 4],
    ]);
  });

  it('[05 §11] a connection that breaks is logged with its reason, deduplicated', async () => {
    const { net, log, connect, flush, dropAndWait } = world();
    net.serve(PATH);
    const link = connect();
    await flush();

    for (let turn = 0; turn < 5; turn += 1) await dropAndWait('read ECONNRESET');
    link.close();

    expect(logged(log)).toEqual(
      [1, 2, 4].map((count) => ({
        level: 'warn',
        kind: 'socket-error',
        path: PATH,
        count,
        detail: 'read ECONNRESET',
      })),
    );
  });

  it.each([
    ['bad-json', (n: number) => frameOfText(`{"secret-${String(n)}`)],
    ['bad-envelope', (n: number) => frameOf({ secret: `secret-${String(n)}` })],
  ])('[05 §11] %s is logged and counted, with nothing of the frame', async (kind, bad) => {
    const { net, log, connect, flush, untilConnect } = world();
    net.serve(PATH);
    const link = connect();
    await flush();

    for (let turn = 0; turn < 5; turn += 1) {
      net.sockets.at(-1)?.receive(bad(turn));
      await flush();
      await untilConnect();
    }
    link.close();

    expect(logged(log)).toEqual(
      [1, 2, 4].map((count) => ({ level: 'warn', kind, path: PATH, count })),
    );
    expect(JSON.stringify(log.entries)).not.toContain('secret');
  });

  it('[05 §11] no fault is logged for a clean drop or for its own close', async () => {
    const { net, log, onEnvelope, connect, flush, dropAndWait } = world();
    net.serve(PATH);
    const link = connect();
    await flush();
    await dropAndWait();

    // The owner closes while frames are still to be delivered.
    onEnvelope.mockImplementation(() => {
      link.close();
    });
    net.sockets.at(-1)?.receive(Buffer.concat([frameOf(response), frameOf(event)]));
    await flush();

    expect(onEnvelope).toHaveBeenCalledTimes(1);
    expect(log.entries).toEqual([]);
  });
});
