import { setImmediate } from 'node:timers/promises';
import { describe, expect, it } from 'vitest';

import {
  address,
  channel,
  deadlineFrom,
  device,
  driverId,
  method,
  millis,
  optional,
  parseAddress,
  reading,
  remote,
  remoteDevice,
  tail,
  Values,
  type Address,
  type Request,
  type Response,
  type ResponseError,
  type Tail,
  type Value,
} from './index.js';
import { fakeContext, type FakeContext } from './testing/index.js';

// Each codec here changes the value, so a cast instead of a decode or encode fails.
const State = Values.struct({ value: Values.bool(), readAt: Values.timestamp() });
const Since = channel(Values.timestamp(), { set: Values.uint64() });
const Total = channel(Values.uint64());
const Reset = method('mutates', Values.timestamp(), Values.uint64(), { errorKinds: ['busy'] });
const Counter = device('DI', {
  '@': reading(State, { subscribe: true }),
  since: Since,
  total: optional(Total),
  reset: Reset,
});

const FAR = driverId('drv');
const at = (t: string): Address => address(FAR, tail(t));
const ROOT = at('DI.01');

type Answer = { readonly body: Value } | { readonly error: ResponseError } | 'silent';

const state = { value: true, readAt: 60 };
const decodedState = { value: true, readAt: new Date(60_000) };

/** Another driver, as a peer of `FakeMessaging`: the test says what each request answers. */
function farDriver(ctx: FakeContext, answer: (req: Request) => Answer) {
  const requests: Request[] = [];
  const listeners = new Set<(changed: Tail, value: Value) => void>();
  ctx.messaging.peer(FAR, {
    onRequest: (req): Promise<Response> => {
      requests.push(req);
      const given = answer(req);
      // A request that is never answered: the deadline of the fake ends it.
      if (given === 'silent') return new Promise<Response>(() => undefined);
      const head = { v: 1 as const, id: req.id, re: req.id };
      return Promise.resolve(
        'error' in given
          ? { ...head, ok: false, error: given.error }
          : { ...head, ok: true, body: given.body },
      );
    },
    onEmit: (listener) => {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    // A device tail covers its sibling fields too (05 §7).
    expand: (pattern) => (pattern === 'DI.01' ? [pattern, tail(pattern, 'since')] : [pattern]),
  });
  return {
    requests,
    emit(changed: string, value: Value): void {
      for (const listener of listeners) listener(tail(changed), value);
    },
  };
}

function setup(answer: (req: Request) => Answer) {
  const ctx = fakeContext();
  return { ctx, far: farDriver(ctx, answer) };
}

const deadlineOf = (ctx: FakeContext) => deadlineFrom(ctx.clock, millis(1234));

describe('remote(): requests', () => {
  it('[09 §8] get decodes the body through the codec of the field', async () => {
    const { ctx, far } = setup(() => ({ body: 60 }));

    await expect(remote(ctx, at('DI.01.since'), Since).get()).resolves.toEqual(new Date(60_000));
    expect(far.requests).toMatchObject([{ method: 'GET', address: at('DI.01.since') }]);
  });

  it('[09 §8] set encodes and decodes the echo through setCodec', async () => {
    const { ctx, far } = setup((req) => ({ body: req.payload ?? null }));

    await expect(remote(ctx, at('DI.01.since'), Since).set(7n)).resolves.toBe(7n);
    expect(far.requests).toMatchObject([{ method: 'SET', payload: '7' }]);
  });

  it('[09 §8] set without a setCodec uses the codec of the field', async () => {
    const { ctx, far } = setup((req) => ({ body: req.payload ?? null }));

    await expect(remote(ctx, at('DI.01.total'), Total).set(9n)).resolves.toBe(9n);
    expect(far.requests).toMatchObject([{ method: 'SET', payload: '9' }]);
  });

  it('[09 §8] call encodes the args and decodes the result', async () => {
    const { ctx, far } = setup(() => ({ body: 60 }));

    await expect(remote(ctx, at('DI.01.reset'), Reset).call(5n)).resolves.toEqual({
      ok: true,
      result: new Date(60_000),
    });
    expect(far.requests).toMatchObject([{ method: 'CALL', payload: '5' }]);
  });

  it('[09 §8] call of a method without args sends no payload', async () => {
    const { ctx, far } = setup(() => ({ body: null }));
    const ping = remote(ctx, at('DI.01.ping'), method('none', Values.void));

    await expect(ping.call(undefined)).resolves.toMatchObject({ ok: true });
    expect(far.requests).toHaveLength(1);
    expect(far.requests[0]).not.toHaveProperty('payload');
  });

  it.each<ResponseError>([
    { kind: 'domain-error', domainErrorKind: 'busy', detail: 'running', info: { left: 3 } },
    { kind: 'unreachable', detail: 'bus down', info: 'x' },
    { kind: 'timeout', detail: 'no reply' },
  ])('[09 §8] call surfaces $kind unchanged', async (error) => {
    const { ctx } = setup(() => ({ error }));

    await expect(remote(ctx, at('DI.01.reset'), Reset).call(1n)).resolves.toEqual({
      ok: false,
      ...error,
    });
  });

  const failure: ResponseError = { kind: 'unknown-address', detail: 'no such tail' };
  const refusal: ResponseError = {
    kind: 'domain-error',
    domainErrorKind: 'locked',
    detail: 'locked',
  };

  it.each([failure, refusal])(
    '[09 §3.11] get rejects with the ResponseError: $kind',
    async (error) => {
      const { ctx } = setup(() => ({ error }));

      await expect(remote(ctx, at('DI.01.since'), Since).get()).rejects.toMatchObject(error);
    },
  );

  it.each([failure, refusal])(
    '[09 §3.11] set rejects with the ResponseError: $kind',
    async (error) => {
      const { ctx } = setup(() => ({ error }));

      await expect(remote(ctx, at('DI.01.since'), Since).set(1n)).rejects.toMatchObject(error);
    },
  );

  it.each(['internal-error', 'bad-payload', 'unknown-address', 'not-ready'] as const)(
    '[09 §3.11] call rejects with the ResponseError: %s',
    async (kind) => {
      const { ctx } = setup(() => ({ error: { kind, detail: 'why' } }));

      await expect(remote(ctx, at('DI.01.reset'), Reset).call(1n)).rejects.toMatchObject({
        kind,
        detail: 'why',
      });
    },
  );

  it('[09 §3.11] call rejects with link-down', async () => {
    const { ctx } = setup(() => ({ body: 60 }));
    ctx.messaging.linkDown(FAR);

    await expect(remote(ctx, at('DI.01.reset'), Reset).call(1n)).rejects.toMatchObject({
      kind: 'link-down',
    });
  });

  it('[09 §3.11] call rejects with deadline-exceeded', async () => {
    const { ctx } = setup(() => 'silent');

    const done = expect(
      remote(ctx, at('DI.01.reset'), Reset).call(1n, deadlineOf(ctx)),
    ).rejects.toMatchObject({ kind: 'deadline-exceeded' });
    await ctx.clock.advance(millis(1234));

    await done;
  });

  it('[09 §3.11] get, set and call reject a body the codec refuses', async () => {
    const { ctx } = setup(() => ({ body: 'not a timestamp' }));
    const since = remote(ctx, at('DI.01.since'), Since);
    const reset = remote(ctx, at('DI.01.reset'), Reset);

    await expect(since.get()).rejects.toThrow();
    await expect(since.set(1n)).rejects.toThrow();
    await expect(reset.call(1n)).rejects.toThrow();
  });

  it('[09 §3.11] the deadline of the caller reaches the request', async () => {
    const { ctx, far } = setup((req) => ({ body: req.method === 'SET' ? '1' : 60 }));
    const deadline = deadlineOf(ctx);
    const since = remote(ctx, at('DI.01.since'), Since);

    await since.get(deadline);
    await since.set(1n, deadline);
    await remote(ctx, at('DI.01.reset'), Reset).call(1n, deadline);

    expect(far.requests.map((r) => r.deadline)).toEqual([deadline, deadline, deadline]);
  });
});

describe('remoteDevice()', () => {
  it('[09 §8] get/set/call round-trip through the field codecs', async () => {
    const { ctx } = setup((req) => {
      if (req.method === 'SET') return { body: req.payload ?? null };
      return { body: req.method === 'CALL' ? 120 : state };
    });
    const dev = remoteDevice(ctx, ROOT, Counter);

    await expect(dev.get()).resolves.toEqual(decodedState);
    await expect(dev.fields.since.set(7n)).resolves.toBe(7n);
    await expect(dev.fields.reset.call(5n)).resolves.toEqual({
      ok: true,
      result: new Date(120_000),
    });
  });

  it('[09 §3.11] "@" is at the device address, another field at <tail>.<key>', () => {
    const { ctx } = setup(() => ({ body: null }));
    const dev = remoteDevice(ctx, ROOT, Counter);

    expect(dev.address).toBe(ROOT);
    expect(dev.fields['@'].address).toBe(ROOT);
    expect(dev.fields.since.address).toBe(at('DI.01.since'));
    expect(dev.fields.total.address).toBe(at('DI.01.total'));
    expect(dev.fields.reset.address).toBe(at('DI.01.reset'));
  });

  it('[09 §8] getFields sends one GET with returnFields and decodes each field', async () => {
    const { ctx, far } = setup(() => ({ body: { '@': state, total: '42' } }));

    await expect(remoteDevice(ctx, ROOT, Counter).getFields(['@', 'total'])).resolves.toEqual({
      '@': decodedState,
      total: 42n,
    });
    expect(far.requests).toHaveLength(1);
    expect(far.requests[0]).toMatchObject({ method: 'GET', address: ROOT });
    expect(far.requests[0]?.options).toEqual({ returnFields: ['@', 'total'] });
  });

  it('[09 §8] getAll sends one GET with returnFields "*"; no key for a method', async () => {
    const { ctx, far } = setup(() => ({ body: { '@': state, since: 60, total: '42' } }));

    const all = await remoteDevice(ctx, ROOT, Counter).getAll();

    expect(all).toStrictEqual({ '@': decodedState, since: new Date(60_000), total: 42n });
    expect(far.requests).toHaveLength(1);
    expect(far.requests[0]).toMatchObject({ method: 'GET', address: ROOT });
    expect(far.requests[0]?.options).toEqual({ returnFields: '*' });
  });

  it('[09 §8] getAll has no key for an unbound field', async () => {
    const { ctx } = setup(() => ({ body: { '@': state, since: 60 } }));

    const all = await remoteDevice(ctx, ROOT, Counter).getAll();

    expect(Object.keys(all).sort()).toEqual(['@', 'since']);
  });

  it('[09 §3.11] getAll rejects a body without a field that is not optional()', async () => {
    const { ctx } = setup(() => ({ body: { '@': state, total: '42' } }));

    await expect(remoteDevice(ctx, ROOT, Counter).getAll()).rejects.toThrow();
  });

  it('[09 §3.11] getFields and getAll reject a body the codec refuses', async () => {
    // Every required field is there, so only the codec can refuse.
    const { ctx } = setup(() => ({ body: { '@': state, since: 60, total: 'not a number' } }));
    const dev = remoteDevice(ctx, ROOT, Counter);

    await expect(dev.getFields(['total'])).rejects.toThrow();
    await expect(dev.getAll()).rejects.toThrow();
  });

  it('[09 §3.11] getFields and getAll reject with the ResponseError', async () => {
    const error: ResponseError = { kind: 'bad-payload', detail: 'unknown field' };
    const { ctx } = setup(() => ({ error }));
    const dev = remoteDevice(ctx, ROOT, Counter);

    await expect(dev.getFields(['total'])).rejects.toMatchObject(error);
    await expect(dev.getAll()).rejects.toMatchObject(error);
  });

  it('[09 §3.11] the deadline of the caller reaches get, getFields and getAll', async () => {
    const { ctx, far } = setup((req) => ({
      body: req.options === undefined ? state : { '@': state, since: 60 },
    }));
    const deadline = deadlineOf(ctx);
    const dev = remoteDevice(ctx, ROOT, Counter);

    await dev.get(deadline);
    await dev.getFields(['@'], deadline);
    await dev.getAll(deadline);

    expect(far.requests.map((r) => r.deadline)).toEqual([deadline, deadline, deadline]);
  });
});

describe('remote(): subscribe', () => {
  const values: Readonly<Record<string, Value>> = {
    'DI.01': state,
    'DI.01.since': 1,
  };
  const current = (req: Request): Answer => ({
    body: values[parseAddress(req.address).tail] ?? null,
  });

  it('[09 §3.11] subscribe decodes each value; unsubscribe stops it', async () => {
    const { ctx, far } = setup(current);
    const seen: Date[] = [];

    const stop = remote(ctx, at('DI.01.since'), Since).subscribe((v) => seen.push(v));
    await setImmediate();
    far.emit('DI.01.since', 2);
    await setImmediate();

    expect(seen).toEqual([new Date(1_000), new Date(2_000)]);

    stop();
    far.emit('DI.01.since', 3);
    await setImmediate();

    expect(seen).toHaveLength(2);
    expect(ctx.messaging.listSubscriptions()).toEqual([]);
  });

  it('[09 §3.11] subscribe passes on only events of its own address', async () => {
    const { ctx, far } = setup(current);
    const seen: unknown[] = [];

    remoteDevice(ctx, ROOT, Counter).fields['@'].subscribe((v) => seen.push(v));
    await setImmediate();
    far.emit('DI.01.since', 2);
    far.emit('DI.01', { value: false, readAt: 120 });
    await setImmediate();

    expect(seen).toEqual([decodedState, { value: false, readAt: new Date(120_000) }]);
  });

  it('[09 §3.11] subscribe drops a value the codec refuses; logs once, with the count', async () => {
    const { ctx, far } = setup(current);
    const seen: Date[] = [];
    const errors = () => ctx.log.entries.filter((entry) => entry.level === 'error');

    remote(ctx, at('DI.01.since'), Since).subscribe((v) => seen.push(v));
    await setImmediate();
    far.emit('DI.01.since', 'not a timestamp');
    far.emit('DI.01.since', 'nor this');
    await setImmediate();

    expect(seen).toEqual([new Date(1_000)]);
    expect(errors()).toHaveLength(1);
    expect(errors()[0]?.fields).toMatchObject({ address: at('DI.01.since') });

    far.emit('DI.01.since', 2);
    await setImmediate();

    expect(seen).toEqual([new Date(1_000), new Date(2_000)]);
    expect(errors()).toHaveLength(1);
    // Log and count (02 §2.3): the number of refused values is in the log.
    expect(ctx.log.entries.flatMap((entry) => Object.values(entry.fields))).toContain(2);
  });
});
