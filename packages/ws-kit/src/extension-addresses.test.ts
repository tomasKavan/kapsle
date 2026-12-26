import { describe, expect, it } from 'vitest';

import type { ApiAddressDecl } from './api-address-decl.js';
import type { ApiRequestCtx } from './api-request-ctx.js';
import {
  extensionRig,
  logged,
  outcome,
  refOf,
  type ExtensionSpec,
} from './testing/extension-fixtures.js';
import { house } from './testing/relay-fixtures.js';
import { events, eventsAt, mark, send, subscribe } from './testing/subscription-fixtures.js';
import type { WsExtension } from './ws-extension.js';

const ALL = ['GET', 'SET', 'CALL', 'SUBSCRIBE'] as const;
const x = '$ext.a.x';
const y = '$ext.a.y';

/** An extension with `apiAddresses` that answers by `answer`, and the requests it got. */
function api(
  apiAddresses: readonly ApiAddressDecl[] = [{ pattern: '$ext.a.*', methods: ALL }],
  answer: (ctx: ApiRequestCtx) => Promise<string> = (ctx) =>
    Promise.resolve(`${ctx.msg.method} ${ctx.msg.address}`),
): { readonly spec: ExtensionSpec; readonly asked: ApiRequestCtx['msg'][] } {
  const asked: ApiRequestCtx['msg'][] = [];
  const extension: WsExtension = {
    apiAddresses,
    onApiRequest: (ctx) => {
      asked.push(ctx.msg);
      return answer(ctx);
    },
  };
  return { spec: { id: 'a', create: () => extension }, asked };
}

/** A list entry with these hooks. */
const hooks = (id: string, extension: WsExtension): ExtensionSpec => ({
  id,
  create: () => extension,
});

/** The api's start, which may fail. */
const start = (...specs: ExtensionSpec[]) => {
  return () => extensionRig({}, specs);
};

describe('extension addresses', () => {
  it('[33 §13] an undeclared $ext.… address answers unknown-address', async () => {
    const a = api([{ pattern: x, methods: ALL }]);
    const r = extensionRig({}, [a.spec]);
    const client = await r.open();

    for (const address of [y, `${x}.more`, '$ext.other.x', '$ext.a']) {
      for (const method of ['GET', 'SUBSCRIBE'] as const) {
        const res = await r.ask(client, { address, method });
        expect(outcome(res), `${method} ${address}`).toBe('unknown-address');
      }
    }
    expect(a.asked).toEqual([]);
    expect(events(client)).toEqual([]);
  });

  it('[33 §13] an undeclared method on a declared address answers unknown-address', async () => {
    const a = api([{ pattern: x, methods: ['GET'] }]);
    const r = extensionRig({}, [a.spec]);
    const client = await r.open();

    for (const method of ['SET', 'CALL', 'SUBSCRIBE'] as const) {
      const res = await r.ask(client, { address: x, method, payload: 1 });
      expect(outcome(res), method).toBe('unknown-address');
    }
    expect(a.asked).toEqual([]);
    expect(outcome(await r.ask(client, { address: x }))).toBe('ok');
  });

  it('[33 §4] another `$` address answers unknown-address', async () => {
    const a = api();
    const r = extensionRig({}, [a.spec]);
    const client = await r.open();

    for (const address of ['$nothing', '$ext', '$a.x']) {
      expect(outcome(await r.ask(client, { address })), address).toBe('unknown-address');
    }
    expect(a.asked).toEqual([]);
  });

  it("[33 §7] a trailing '*' matches one or more segments, not zero", async () => {
    const a = api([{ pattern: `${x}.*`, methods: ['GET'] }]);
    const r = extensionRig({}, [a.spec]);
    const client = await r.open();

    for (const address of [`${x}.one`, `${x}.one.two`]) {
      expect(outcome(await r.ask(client, { address })), address).toBe('ok');
    }
    for (const address of [x, `${x}y.one`]) {
      expect(outcome(await r.ask(client, { address })), address).toBe('unknown-address');
    }
  });

  it("[33 §13] a pattern outside the extension's prefix fails start", () => {
    expect(start(api([{ pattern: x, methods: ALL }]).spec)).not.toThrow();

    for (const pattern of ['$ext.b.x', '$ext.ab.x', '$ext.x', '$links', 'a.x', '$ext.*']) {
      expect(start(api([{ pattern, methods: ALL }]).spec), pattern).toThrow();
    }
  });

  it('[33 §13] two overlapping patterns fail start', () => {
    const declare = (...patterns: string[]) =>
      api(patterns.map((pattern) => ({ pattern, methods: ['GET'] }))).spec;
    // `x.*` does not cover `x` itself
    expect(start(declare(`${x}.*`, x, y))).not.toThrow();

    expect(start(declare(`${x}.*`, `${x}.one`))).toThrow();
    expect(start(declare('$ext.a.*', `${x}.*`))).toThrow();
    expect(start(declare(x, x))).toThrow();
  });

  it('[33 §13] a repeated extension id fails start', () => {
    expect(start({ id: 'a' }, { id: 'b' })).not.toThrow();

    expect(start({ id: 'a' }, { id: 'b' }, { id: 'a' })).toThrow();
  });

  it('[33 §7] GET, SET, CALL reach onApiRequest after every beforeRequest; its value is the body', async () => {
    const order: string[] = [];
    const a = api(undefined, (ctx) => {
      order.push('api');
      return Promise.resolve(`got ${JSON.stringify(ctx.msg.payload ?? null)}`);
    });
    // both later in the list than the answering one
    const r = extensionRig({}, [
      a.spec,
      hooks('b', {
        beforeRequest: () => {
          order.push('b');
        },
      }),
      hooks('c', {
        beforeRequest: (ctx) => {
          order.push('c');
          if (ctx.msg.method !== 'GET') ctx.msg = { ...ctx.msg, payload: 'changed' };
        },
      }),
    ]);
    const client = await r.open();

    for (const method of ['GET', 'SET', 'CALL'] as const) {
      order.length = 0;
      const payload = method === 'GET' ? {} : { payload: 'sent' };
      const res = await r.ask(client, { id: method, address: x, method, ...payload });

      const got = method === 'GET' ? 'got null' : 'got "changed"';
      expect(res).toEqual({ re: method, ok: true, body: got });
      expect(order).toEqual(['b', 'c', 'api']);
    }
    expect(a.asked.map(({ method }) => method)).toEqual(['GET', 'SET', 'CALL']);
  });

  it('[29 §5] a beforeRequest refuses → onApiRequest is not called', async () => {
    const refusal = { kind: 'acl', code: 'denied' };
    const a = api();
    const r = extensionRig({}, [
      a.spec,
      hooks('b', {
        beforeRequest: (ctx) => {
          ctx.refuse(refusal);
        },
      }),
    ]);
    const client = await r.open();

    for (const method of ['GET', 'SET', 'CALL', 'SUBSCRIBE'] as const) {
      const res = await r.ask(client, { id: method, address: x, method, payload: 1 });
      expect(res).toEqual({ re: method, ok: false, error: refusal });
    }
    expect(a.asked).toEqual([]);
    expect(events(client)).toEqual([]);
  });

  it('[33 §7] ctx.refuse in onApiRequest answers the refusal as wire error', async () => {
    const refusal = { kind: 'inspector', code: 'too-big', detail: 'no more' };
    const a = api(undefined, (ctx) => ctx.refuse(refusal));
    const r = extensionRig({}, [a.spec]);
    const client = await r.open();

    await expect(
      r.ask(client, { id: '1', address: x, method: 'SET', payload: 1 }),
    ).resolves.toEqual({ re: '1', ok: false, error: refusal });
  });

  it('[33 §7] afterRequest runs on the response of an extension address, in reverse order', async () => {
    const wrap = (name: string): WsExtension => ({
      afterRequest: (ctx) => {
        if (ctx.res.ok) ctx.res = { ...ctx.res, body: { [name]: ctx.res.body } };
      },
    });
    const r = extensionRig({}, [api().spec, hooks('b', wrap('b')), hooks('c', wrap('c'))]);
    const client = await r.open();

    await expect(r.ask(client, { id: '1', address: x })).resolves.toEqual({
      re: '1',
      ok: true,
      body: { b: { c: `GET ${x}` } },
    });
  });

  it('[29 §8] a throwing onApiRequest answers internal-error with a ref, and is logged', async () => {
    const a = api(undefined, () => Promise.reject(new Error('secret of the api')));
    const r = extensionRig({}, [a.spec]);
    const client = await r.open();

    const res = await r.ask(client, { address: x });

    expect(res).toMatchObject({ ok: false, error: { kind: 'internal-error' } });
    expect(refOf(res)).not.toBe('');
    expect(logged(r.log, 'secret of the api', refOf(res))).toBe(true);
    expect(JSON.stringify(client.received)).not.toContain('secret of the api');
    expect(client.closed).toBeNull();
  });
});

describe('subscriptions to extension addresses', () => {
  it('[33 §13] SUBSCRIBE answers ok, then a read through onApiRequest without seq', async () => {
    const a = api();
    const r = extensionRig({}, [a.spec]);
    const client = await r.open();
    const from = mark(client);

    client.send({ id: '1', address: x, method: 'SUBSCRIBE' });
    await r.settle();

    expect(client.received.slice(from)).toEqual([
      { re: '1', ok: true, body: null },
      { address: x, value: `GET ${x}` },
    ]);
    expect(a.asked).toMatchObject([{ method: 'GET', address: x }]);
  });

  it('[33 §6.2] that read fails → an event with `error`, no value', async () => {
    const refusal = { kind: 'inspector', code: 'gone' };
    const a = api(undefined, (ctx) => {
      if (ctx.msg.address === x) return ctx.refuse(refusal);
      return Promise.reject(new Error('secret of the api'));
    });
    const r = extensionRig({}, [a.spec]);
    const client = await r.open();

    await subscribe(r, client, x, y);

    expect(eventsAt(client, x)).toEqual([{ address: x, error: refusal }]);
    expect(eventsAt(client, y)).toMatchObject([{ error: { kind: 'internal-error' } }]);
    expect(eventsAt(client, y)[0]).not.toHaveProperty('value');
    expect(JSON.stringify(client.received)).not.toContain('secret of the api');
  });

  it('[33 §13] publish reaches only the subscribed sessions that `to` selects', async () => {
    const r = extensionRig({}, [api().spec]);
    const ann = await r.open({ user: 'ann' });
    const bob = await r.open({ user: 'bob' });
    const idle = await r.open({ user: 'ann' });
    await subscribe(r, ann, x);
    await subscribe(r, bob, x);
    const from = { ann: mark(ann), bob: mark(bob), idle: mark(idle) };

    r.context('a').publish(x, 'news', (session) => session.hello['user'] === 'ann');
    await r.settle();

    expect(events(ann, from.ann)).toMatchObject([{ address: x, value: 'news' }]);
    expect(events(bob, from.bob)).toEqual([]);
    expect(events(idle, from.idle)).toEqual([]);
  });

  it('[33 §7] publish without `to` reaches every subscriber of the address, and no other', async () => {
    const r = extensionRig({}, [api().spec]);
    const first = await r.open();
    const second = await r.open();
    const other = await r.open();
    await subscribe(r, first, x);
    await subscribe(r, second, x, y);
    await subscribe(r, other, y);
    const from = { first: mark(first), second: mark(second), other: mark(other) };

    r.context('a').publish(x, 'news');
    await r.settle();

    expect(events(first, from.first)).toEqual([expect.objectContaining({ address: x })]);
    expect(events(second, from.second)).toEqual([expect.objectContaining({ address: x })]);
    expect(events(second, from.second)).toMatchObject([{ value: 'news' }]);
    expect(events(other, from.other)).toEqual([]);
  });

  it('[33 §7] UNSUBSCRIBE, or the end of the session, stops the events', async () => {
    const r = extensionRig({}, [api().spec]);
    const left = await r.open({ user: 'left' });
    const gone = await r.open({ user: 'gone' });
    const stays = await r.open({ user: 'stays' });
    for (const client of [left, gone, stays]) await subscribe(r, client, x);

    await expect(send(r, left, 'UNSUBSCRIBE', x)).resolves.toMatchObject({ ok: true });
    gone.close();
    await r.settle();
    const from = { left: mark(left), stays: mark(stays) };
    const offered: unknown[] = [];
    r.context('a').publish(x, 'news', (session) => {
      offered.push(session.hello['user']);
      return true;
    });
    await r.settle();

    expect(offered).toEqual(['stays']);
    expect(events(left, from.left)).toEqual([]);
    expect(events(stays, from.stays)).toMatchObject([{ value: 'news' }]);
  });

  it('[33 §6.1] subscriptions to extension addresses count to maxSubscriptions', async () => {
    const tooMany = { kind: 'ws', code: 'too-many-subscriptions' };
    const r = extensionRig({ d1: house() }, [api().spec], { limits: { maxSubscriptions: 2 } });
    const client = await r.open();
    await subscribe(r, client, x, 'd1:r1');

    for (const address of [y, 'd1:r1.level']) {
      await expect(send(r, client, 'SUBSCRIBE', address)).resolves.toMatchObject({
        ok: false,
        error: tooMany,
      });
    }
    await send(r, client, 'UNSUBSCRIBE', x);
    await subscribe(r, client, y);
  });

  it('[33 §6.3] published events pass onPush, in reverse list order', async () => {
    const wrap = (name: string): WsExtension => ({
      onPush: (_, push) => ({ ...push, value: { [name]: push.value ?? null } }),
    });
    const r = extensionRig({}, [api().spec, hooks('b', wrap('b')), hooks('c', wrap('c'))]);
    const client = await r.open();
    await subscribe(r, client, x);
    const from = mark(client);

    r.context('a').publish(x, 'news');
    await r.settle();

    expect(events(client, from)).toMatchObject([{ address: x, value: { b: { c: 'news' } } }]);
  });

  it('[33 §6.3] published events coalesce per address under backpressure', async () => {
    const r = extensionRig({}, [api().spec], { backpressure: { highWaterBytes: 1 } });
    const client = await r.open();
    await subscribe(r, client, x, y);
    const from = mark(client);

    client.pause();
    for (const n of [1, 2, 3]) r.context('a').publish(x, n);
    for (const n of [4, 5]) r.context('a').publish(y, n);
    await r.settle();
    client.resume();
    await r.settle();

    // the first is written into the empty buffer, the others wait
    const values = (address: string) => eventsAt(client, address, from).map(({ value }) => value);
    expect(values(x)).toEqual([1, 3]);
    expect(values(y)).toEqual([5]);
  });
});

describe('deadlines of extension addresses', () => {
  const limits = { defaultTimeoutMs: 1000, maxTimeoutMs: 3000 };
  const late = { kind: 'deadline-exceeded' };

  /** An extension whose `onApiRequest` answers only when the test says so. */
  function held() {
    const asked: { resolve: (value: string) => void; reject: (error: Error) => void }[] = [];
    const a = api(
      undefined,
      () =>
        new Promise<string>((resolve, reject) => {
          asked.push({ resolve, reject });
        }),
    );
    return { spec: a.spec, asked };
  }

  const responses = (client: { readonly received: readonly unknown[] }, id: string) =>
    client.received.filter(
      (frame) => typeof frame === 'object' && frame !== null && 're' in frame && frame.re === id,
    );

  /** Expects `deadline-exceeded` for the request `id` after `ms`, and nothing before. */
  async function expiresAfter(
    r: ReturnType<typeof extensionRig>,
    client: Parameters<typeof send>[1],
    id: string,
    ms: number,
  ): Promise<void> {
    await r.advance(ms - 1);
    expect(responses(client, id), `${id} before ${String(ms)} ms`).toEqual([]);
    await r.advance(1);
    expect(responses(client, id), `${id} at ${String(ms)} ms`).toMatchObject([
      { ok: false, error: late },
    ]);
  }

  it('[33 §5] onApiRequest not answering within timeoutMs answers deadline-exceeded', async () => {
    const h = held();
    const r = extensionRig({}, [h.spec], { limits });
    const client = await r.open();

    for (const method of ['GET', 'SET', 'CALL'] as const) {
      client.send({ id: method, address: x, method, payload: 1, timeoutMs: 2000 });
      await expiresAfter(r, client, method, 2000);
    }

    // the id is no longer in flight
    client.send({ id: 'GET', address: x, method: 'GET' });
    await r.settle();
    h.asked.at(-1)?.resolve('again');
    await r.settle();
    expect(responses(client, 'GET').at(-1)).toEqual({ re: 'GET', ok: true, body: 'again' });
  });

  it('[33 §5] without timeoutMs onApiRequest has defaultTimeoutMs', async () => {
    const r = extensionRig({}, [held().spec], { limits });
    const client = await r.open();

    client.send({ id: '1', address: x, method: 'GET' });

    await expiresAfter(r, client, '1', limits.defaultTimeoutMs);
  });

  it('[33 §5] a timeoutMs above maxTimeoutMs is clamped for onApiRequest', async () => {
    const r = extensionRig({}, [held().spec], { limits });
    const client = await r.open();

    client.send({ id: '1', address: x, method: 'CALL', timeoutMs: 60_000 });

    await expiresAfter(r, client, '1', limits.maxTimeoutMs);
  });

  it('[33 §5] what onApiRequest gives after the deadline is dropped', async () => {
    const h = held();
    const r = extensionRig({}, [h.spec], { limits });
    const client = await r.open();
    for (const id of ['value', 'failure']) client.send({ id, address: x, method: 'GET' });
    await r.advance(limits.defaultTimeoutMs);
    const from = mark(client);

    h.asked[0]?.resolve('too late');
    h.asked[1]?.reject(new Error('too late'));
    await r.settle();

    expect(client.received.slice(from)).toEqual([]);
    expect(responses(client, 'value')).toMatchObject([{ error: late }]);
    expect(responses(client, 'failure')).toMatchObject([{ error: late }]);
    expect(client.closed).toBeNull();
  });

  it('[33 §5] the timer of the deadline ends once onApiRequest answers', async () => {
    const h = held();
    const r = extensionRig({}, [h.spec], { limits });
    const client = await r.open();
    const idle = r.clock.pending;

    client.send({ id: '1', address: x, method: 'GET' });
    await r.settle();
    expect(r.clock.pending).toBeGreaterThan(idle);
    h.asked[0]?.resolve('in time');
    await r.settle();

    expect(responses(client, '1')).toEqual([{ re: '1', ok: true, body: 'in time' }]);
    expect(r.clock.pending).toBe(idle);
  });

  it('[33 §6.2] the read after SUBSCRIBE not answering → an event with `error`, no value', async () => {
    const h = held();
    const r = extensionRig({}, [h.spec], { limits });
    const client = await r.open();
    await subscribe(r, client, x);

    await r.advance(limits.defaultTimeoutMs - 1);
    expect(events(client)).toEqual([]);
    await r.advance(1);
    h.asked[0]?.resolve('too late');
    await r.settle();

    expect(events(client)).toMatchObject([{ address: x, error: late }]);
    expect(events(client)).toHaveLength(1);
    expect(events(client)[0]).not.toHaveProperty('value');
  });
});
