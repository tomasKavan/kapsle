import type { Value } from '@kapsle/client';
import { driverId, tail } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { IntrospectCtx } from './introspect-ctx.js';
import { house, relayRig, safe } from './testing/relay-fixtures.js';
import { events, mark, send, subscribe } from './testing/subscription-fixtures.js';
import type { WsExtension } from './ws-extension.js';

const at = 'd1:$introspect';

const object = z.record(z.string(), z.json());
const members = (value: Value | undefined) => object.parse(value);

/** Writes who the payload is for into it. */
const tagged: WsExtension = {
  afterIntrospect: (ctx) => {
    ctx.payload = { ...members(ctx.payload), for: ctx.session.hello['who'] ?? null };
  },
};

/** A house, and `add()` to bind one more device later. */
function growing(extensions: readonly WsExtension[] = []) {
  const r = relayRig({ d1: house() }, extensions);
  const add = async (at: string): Promise<void> => {
    r.links.d1.driver.bind(tail(at), safe, { '@': { on: false }, level: 1, pin: '0000' });
    await r.settle();
  };
  return { r, add };
}

/** The field keys of each kind `test.safe` in the payload. */
const safeFields = (payload: Value | undefined): string[] => {
  const kind = members(members(payload)['kinds'])['test.safe'];
  return Object.keys(members(members(kind)['fields'])).sort();
};

describe('introspect hooks', () => {
  it('[33 §5] GET $introspect passes beforeIntrospect in order, afterIntrospect in reverse', async () => {
    const order: string[] = [];
    const seen: IntrospectCtx[] = [];
    const named = (name: string): WsExtension => ({
      beforeIntrospect: (ctx) => {
        order.push(`before ${name}`);
        seen.push(ctx);
      },
      afterIntrospect: (ctx) => {
        order.push(`after ${name}`);
        const before = members(ctx.payload)['passed'];
        ctx.payload = {
          ...members(ctx.payload),
          passed: [...z.array(z.string()).parse(before ?? []), name],
        };
      },
    });
    const { r } = growing([named('a'), named('b')]);
    const client = await r.open();

    const res = await send(r, client, 'GET', at);

    expect(order).toEqual(['before a', 'before b', 'after b', 'after a']);
    expect(res).toMatchObject({ ok: true, body: { type: 'driver-kit', passed: ['b', 'a'] } });
    expect(seen[0]?.driver).toBe(driverId('d1'));
    expect(client.received).toContainEqual(
      expect.objectContaining({ type: 'hello', session: seen[0]?.session.id }),
    );
  });

  it('[33 §6.1] SUBSCRIBE $introspect: the read and each change pass the hooks, per session', async () => {
    const { r, add } = growing([tagged]);
    const a = await r.open({ who: 'a' });
    const b = await r.open({ who: 'b' });

    await subscribe(r, a, at);
    await subscribe(r, b, at);
    await add('s1');

    for (const [client, who] of [
      [a, 'a'],
      [b, 'b'],
    ] as const) {
      const got = events(client);
      expect(got.map(({ value }) => members(value)['form'])).toEqual(['full', 'change']);
      expect(got.map(({ value }) => members(value)['for'])).toEqual([who, who]);
    }
  });

  it('[29 §5] forbidden fields are left out of $introspect events too', async () => {
    const { r, add } = growing();
    const early = await r.open();
    await subscribe(r, early, at);
    await add('s1');
    const late = await r.open();
    await subscribe(r, late, at);

    expect(safeFields(events(early).at(-1)?.value)).toEqual(['@', 'level']);
    expect(safeFields(events(late).at(-1)?.value)).toEqual(['@', 'level']);
    expect(events(early)).toHaveLength(2);
  });

  it("[33 §6.1] options.since is used for the api's read of $introspect", async () => {
    const { r, add } = growing();
    const client = await r.open();
    const full = await send(r, client, 'GET', at);
    if (!full.ok) throw new Error('no introspection');
    const since = members(full.body)['generation'] ?? null;
    await add('s1');
    const before = r.links.d1.requests.length;

    await send(r, client, 'SUBSCRIBE', at, { options: { since } });

    expect(events(client)).toHaveLength(1);
    expect(events(client)[0]).not.toHaveProperty('seq');
    expect(members(events(client)[0]?.value)['form']).toBe('change');
    expect(r.links.d1.requests.slice(before).map((req) => req.options)).toEqual([{ since }]);
  });

  it("[33 §5] a client's (un)subscribe of $introspect leaves the api's own copy following", async () => {
    const { r, add } = growing();
    const client = await r.open();
    await subscribe(r, client, at);
    await add('s1');
    await expect(send(r, client, 'GET', 'd1:s1')).resolves.toMatchObject({ ok: true });

    await send(r, client, 'UNSUBSCRIBE', at);
    const from = mark(client);
    await add('s2');

    expect(events(client, from)).toEqual([]);
    await expect(send(r, client, 'GET', 'd1:s2')).resolves.toMatchObject({ ok: true });
    expect(r.messaging.listSubscriptions()).toContain(at);
  });

  it('[33 §7] a throwing introspect hook: a GET answers internal-error, an event is dropped', async () => {
    let broken = false;
    const extension: WsExtension = {
      afterIntrospect: (ctx) => {
        if (broken && ctx.session.hello['who'] === 'a') throw new Error('secret of the hook');
      },
    };
    const { r, add } = growing([extension]);
    const a = await r.open({ who: 'a' });
    const b = await r.open({ who: 'b' });
    await subscribe(r, a, at);
    await subscribe(r, b, at);
    broken = true;
    const fromA = mark(a);
    const fromB = mark(b);

    await add('s1');

    expect(events(a, fromA)).toEqual([]);
    expect(events(b, fromB)).toHaveLength(1);
    await expect(send(r, a, 'GET', at)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'internal-error' },
    });
    expect(a.closed).toBeNull();
    expect(JSON.stringify(a.received)).not.toContain('secret of the hook');
    expect(r.log.entries.filter(({ level }) => level === 'error').length).toBeGreaterThan(1);
  });
});
