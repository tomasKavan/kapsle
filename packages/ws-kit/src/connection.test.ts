import type { Value } from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import { deferred, first, rig, sessionRecorder } from './testing/session-host-fixtures.js';
import type { WsExtension } from './ws-extension.js';

const MIB = 1024 * 1024;

/** An extension whose `onConnection` waits for `release`. */
function gate(): { extension: WsExtension; release: () => void } {
  const { promise, resolve } = deferred();
  return { extension: { onConnection: () => promise }, release: resolve };
}

/** `msg` with a `pad` that makes its frame exactly `bytes` long in UTF-8, mostly two-byte letters. */
function padded(msg: Record<string, Value>, bytes: number): Record<string, Value> {
  const free = bytes - Buffer.byteLength(JSON.stringify({ ...msg, pad: '' }));
  return { ...msg, pad: 'é'.repeat(Math.floor(free / 2)) + 'a'.repeat(free % 2) };
}

const HELLO = { type: 'hello', v: 1 };

const serverHello: unknown = expect.objectContaining({ type: 'hello', v: 1, apiId: 'ws' });

describe('connection', () => {
  it('[33 §13] no hello in 10 s closes with 4408', async () => {
    const r = rig();
    const client = r.connect();

    await r.advance(9_999);
    expect(client.closed).toBeNull();

    await r.advance(1);
    expect(client.closed?.code).toBe(4408);
  });

  it('[33 §13] a wrong `v` gets `unsupported` and 4426', async () => {
    const recorder = sessionRecorder();
    const r = rig([recorder.extension]);
    const client = r.connect();

    client.send({ type: 'hello', v: 2 });
    await r.settle();

    expect(client.received).toEqual([{ type: 'unsupported', v: [1] }]);
    expect(client.closed?.code).toBe(4426);
    expect(recorder.sessions).toHaveLength(0);
  });

  it('[33 §13] a request before the server hello closes with 4400', async () => {
    const early = rig();
    const silent = early.connect();
    void silent.request('ONB:2.unipi.ro.04', 'GET');
    await early.settle();
    expect(silent.closed?.code).toBe(4400);

    const slow = gate();
    const r = rig([slow.extension]);
    const client = await r.open();
    expect(client.closed).toBeNull();
    void client.request('ONB:2.unipi.ro.04', 'GET');
    await r.settle();
    expect(client.closed?.code).toBe(4400);

    slow.release();
    await r.settle();
    expect(client.received).toEqual([]);
  });

  it('[33 §2] a hello just before 10 s is accepted, also with a slow onConnection', async () => {
    const slow = gate();
    const r = rig([slow.extension]);
    const client = r.connect();

    await r.advance(9_999);
    client.hello();
    await r.advance(60_000);
    expect(client.closed).toBeNull();

    slow.release();
    await r.settle();
    expect(client.received).toEqual([serverHello]);
    await r.advance(60_000);
    expect(client.closed).toBeNull();
  });

  it('[33 §2] a first message that is a control other than hello closes with 4400', async () => {
    const r = rig();
    const client = r.connect();

    client.send({ type: 'auth', token: 't' });
    await r.settle();

    expect(client.closed?.code).toBe(4400);
    expect(client.received).toEqual([]);
  });

  it('[33 §2] the server hello carries v, apiId, kapsleVersion, session and limits', async () => {
    const recorder = sessionRecorder();
    const r = rig([recorder.extension]);

    const client = await r.open();
    const anyObject: unknown = expect.any(Object);

    expect(client.received).toEqual([
      {
        type: 'hello',
        v: 1,
        apiId: 'ws',
        kapsleVersion: '1.2.3',
        session: first(recorder.sessions).id,
        limits: anyObject,
      },
    ]);
    expect(first(recorder.sessions).id).not.toBe('');
    expect(client.closed).toBeNull();
  });

  it('[33 §2] other keys of the hello are accepted and reach session.hello', async () => {
    const recorder = sessionRecorder();
    const r = rig([recorder.extension]);

    const client = await r.open({ client: 'inspector/1.4.0', lang: 'cs' });

    expect(client.closed).toBeNull();
    expect(first(recorder.sessions).hello).toEqual({
      type: 'hello',
      v: 1,
      client: 'inspector/1.4.0',
      lang: 'cs',
    });
  });

  it('[33 §2] when the api stops, every connection closes with 1001', async () => {
    const slow = deferred();
    let holding = false;
    const r = rig([{ onConnection: () => (holding ? slow.promise : Promise.resolve()) }]);
    const open = await r.open();
    const silent = r.connect();
    holding = true;
    const waiting = await r.open();

    const stopped = r.host.stop();
    await r.settle();

    expect([open, silent, waiting].map((c) => c.closed?.code)).toEqual([1001, 1001, 1001]);
    slow.resolve();
    await stopped;
  });

  it('[33 §3] a frame that is not JSON closes with 4400', async () => {
    const r = rig();
    const codes: number[] = [];
    const frames: ((frame: string) => void)[] = [];
    r.host.acceptConnection({
      send: () => undefined,
      onFrame: (cb) => {
        frames.push(cb);
      },
      onClose: () => undefined,
      close: (code) => {
        codes.push(code);
      },
    });

    first(frames)('{ "type": "hello",');
    await r.settle();

    expect(codes).toEqual([4400]);
  });

  it('[33 §3] JSON that is no message closes with 4400', async () => {
    const r = rig();
    const notMessages: readonly Value[] = [[HELLO], 7, null, {}];

    for (const msg of notMessages) {
      const before = r.connect();
      before.send(msg);
      await r.settle();
      expect(before.closed?.code, `before the hello: ${JSON.stringify(msg)}`).toBe(4400);

      const after = await r.open();
      after.send(msg);
      await r.settle();
      expect(after.closed?.code, `open: ${JSON.stringify(msg)}`).toBe(4400);
    }
  });

  it('[33 §3] a deeply nested frame within the limit is handled like any other', async () => {
    const depth = 100_000;
    // raw text: `JSON.stringify` of a value this deep overflows the stack
    const nested = '['.repeat(depth) + ']'.repeat(depth);
    const hello = `{"type":"hello","v":1,"deep":${nested}}`;
    expect(Buffer.byteLength(hello)).toBeLessThan(MIB);
    const recorder = sessionRecorder();
    const r = rig([recorder.extension]);
    const connect = () => {
      const sent: string[] = [];
      const codes: number[] = [];
      const frames: ((frame: string) => void)[] = [];
      r.host.acceptConnection({
        send: (frame) => {
          sent.push(frame);
        },
        onFrame: (cb) => {
          frames.push(cb);
        },
        onClose: () => undefined,
        close: (code) => {
          codes.push(code);
        },
      });
      return { sent, codes, frame: first(frames) };
    };

    const open = connect();
    open.frame(hello);
    await r.settle();
    expect(open.codes).toEqual([]);
    expect(open.sent.map((f): unknown => JSON.parse(f))).toEqual([serverHello]);
    expect(first(recorder.sessions).hello).toHaveProperty('deep');

    const early = connect();
    early.frame(nested);
    open.frame(nested);
    await r.settle();
    expect(early.codes).toEqual([4400]);
    expect(open.codes).toEqual([4400]);
  });

  it('[33 §11] limits have defaults, and configured values are sent', async () => {
    const defaults = {
      maxMessageBytes: MIB,
      maxSubscriptions: 10_000,
      defaultTimeoutMs: 5_000,
      maxTimeoutMs: 600_000,
    };
    const configured = {
      maxMessageBytes: 2_048,
      maxSubscriptions: 3,
      defaultTimeoutMs: 100,
      maxTimeoutMs: 200,
    };

    const byDefault = await rig().open();
    const byConfig = await rig([], configured).open();
    const partly = await rig([], { maxSubscriptions: 3 }).open();

    expect(byDefault.received).toEqual([expect.objectContaining({ limits: defaults })]);
    expect(byConfig.received).toEqual([expect.objectContaining({ limits: configured })]);
    expect(partly.received).toEqual([
      expect.objectContaining({ limits: { ...defaults, maxSubscriptions: 3 } }),
    ]);
  });

  it('[33 §11] a message above maxMessageBytes in UTF-8 closes with 1009', async () => {
    for (const [limit, limits] of [
      [100, { maxMessageBytes: 100 }],
      [MIB, undefined],
    ] as const) {
      const r = rig([{ messageTypes: ['note'] }], limits);

      const atLimit = r.connect();
      atLimit.send(padded(HELLO, limit));
      await r.settle();
      expect(atLimit.received).toEqual([serverHello]);
      atLimit.send(padded({ type: 'note' }, limit));
      await r.settle();
      expect(atLimit.closed).toBeNull();

      atLimit.send(padded({ type: 'note' }, limit + 1));
      await r.settle();
      expect(atLimit.closed?.code).toBe(1009);

      const above = r.connect();
      above.send(padded(HELLO, limit + 1));
      await r.settle();
      expect(above.closed?.code).toBe(1009);
      expect(above.received).toEqual([]);
    }
  });
});
