import type { WireError, WireResponse } from '@kapsle/client';
import type { FakeLogger } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { house, relayRig } from './testing/relay-fixtures.js';
import { deferred } from './testing/session-host-fixtures.js';
import { events, mark, subscribe } from './testing/subscription-fixtures.js';
import type { WsExtension } from './ws-extension.js';

/** The `ref` of an `internal-error` response that holds nothing else (29 §8). */
function refOf(res: WireResponse): string {
  if (res.ok) throw new Error('the request was not refused');
  const error: WireError = res.error;
  expect(Object.keys(error).sort()).toEqual(['kind', 'ref']);
  expect(error.kind).toBe('internal-error');
  if (!('ref' in error) || typeof error.ref !== 'string') throw new Error('no ref');
  expect(error.ref).not.toBe('');
  return error.ref;
}

/** Whether one log entry holds both `ref` and `detail`. */
function logged(log: FakeLogger, ref: string, detail: string): boolean {
  return log.entries.some(({ msg, fields, err }) => {
    const cause = err instanceof Error ? err.message : err;
    const text = JSON.stringify([msg, fields, cause]);
    return text.includes(ref) && text.includes(detail);
  });
}

/** Writes its two hooks into `order`. */
function named(name: string, order: string[]): WsExtension {
  return {
    beforeRequest: () => {
      order.push(`before ${name}`);
    },
    afterRequest: () => {
      order.push(`after ${name}`);
    },
  };
}

/** Writes each push it saw and wraps its value in its name. */
function wrapping(name: string, order: string[]): WsExtension {
  return {
    onPush: (_, push) => {
      order.push(`${name} ${push.address}${push.seq === undefined ? '' : ' seq'}`);
      return { ...push, value: { [name]: push.value ?? null } };
    },
  };
}

const level = 'd1:r1.level';

describe('onPush', () => {
  it("[33 §7] onPush runs in reverse list order, on driver events, the api's reads and $links", async () => {
    const order: string[] = [];
    const home = house();
    const r = relayRig({ d1: home }, [wrapping('a', order), wrapping('b', order)]);
    const first = await r.open();
    const second = await r.open();
    await subscribe(r, first, level);

    order.length = 0;
    let from = mark(second);
    await subscribe(r, second, level);
    expect(order).toEqual([`b ${level}`, `a ${level}`]);
    expect(events(second, from)).toEqual([{ address: level, value: { a: { b: 7 } } }]);

    order.length = 0;
    from = mark(second);
    home.devices.r1.set('level', 8);
    await r.settle();
    // once for each of the two sessions
    expect(order).toEqual([`b ${level} seq`, `a ${level} seq`, `b ${level} seq`, `a ${level} seq`]);
    expect(events(second, from)).toMatchObject([{ value: { a: { b: 8 } } }]);

    order.length = 0;
    from = mark(second);
    await subscribe(r, second, '$links');
    expect(order).toEqual(['b $links', 'a $links']);
    expect(events(second, from)).toEqual([
      { address: '$links', value: { a: { b: [{ driver: 'd1', up: true }] } } },
    ]);
  });

  it('[33 §13] onPush returning null drops the event, only for that session', async () => {
    const extension: WsExtension = {
      onPush: (session, push) => (session.hello['mute'] === true ? null : push),
    };
    const home = house();
    const r = relayRig({ d1: home }, [extension]);
    const muted = await r.open({ mute: true });
    const heard = await r.open();
    await subscribe(r, muted, level);
    await subscribe(r, heard, level);
    const from = mark(heard);

    home.devices.r1.set('level', 8);
    await r.settle();

    expect(events(muted)).toEqual([]);
    expect(events(heard, from)).toMatchObject([{ address: level, value: 8 }]);
  });

  it('[33 §7] a throwing onPush drops the event and logs', async () => {
    const extension: WsExtension = {
      onPush: (_, push) => {
        if (push.value === 8) throw new Error('secret of the hook');
        return push;
      },
    };
    const home = house();
    const r = relayRig({ d1: home }, [extension]);
    const client = await r.open();
    await subscribe(r, client, level);
    const from = mark(client);

    home.devices.r1.set('level', 8);
    home.devices.r1.set('level', 9);
    await r.settle();

    expect(events(client, from)).toMatchObject([{ address: level, value: 9 }]);
    expect(events(client, from)).toHaveLength(1);
    expect(client.closed).toBeNull();
    expect(
      r.log.entries.some(({ err }) => err instanceof Error && err.message === 'secret of the hook'),
    ).toBe(true);
  });
});

describe('request hooks', () => {
  it('[33 §13] beforeRequest runs in list order and is awaited, afterRequest in reverse', async () => {
    const order: string[] = [];
    const wait = deferred();
    const slow: WsExtension = {
      ...named('a', order),
      beforeRequest: async () => {
        order.push('before a');
        await wait.promise;
        order.push('a settled');
      },
    };
    const r = relayRig({ d1: house() }, [slow, named('b', order), named('c', order)]);
    const client = await r.open();

    const answered = client.request('d1:r1', 'GET');
    await r.settle();

    expect(order).toEqual(['before a']);
    expect(r.links.d1.reached('r1')).toEqual([]);

    wait.resolve();
    await r.settle();

    await expect(answered).resolves.toMatchObject({ ok: true });
    expect(order).toEqual([
      'before a',
      'a settled',
      'before b',
      'before c',
      'after c',
      'after b',
      'after a',
    ]);
  });

  it('[33 §7] a change to ctx.msg is relayed, a change to ctx.res reaches the client', async () => {
    const extension: WsExtension = {
      beforeRequest: (ctx) => {
        ctx.msg = { ...ctx.msg, payload: { on: true } };
      },
      afterRequest: (ctx) => {
        if (ctx.res.ok) ctx.res = { ...ctx.res, body: { was: ctx.res.body } };
      },
    };
    const home = house();
    const r = relayRig({ d1: home }, [extension]);
    const client = await r.open();

    await expect(
      r.ask(client, { id: '1', address: 'd1:r1', method: 'SET', payload: { on: false } }),
    ).resolves.toEqual({ re: '1', ok: true, body: { was: { on: true } } });
    expect(home.devices.r1.sets).toEqual([{ field: '@', value: { on: true } }]);
  });

  it('[29 §5] ctx.refuse answers the refusal as wire error, the driver never sees the call', async () => {
    const refusal = { kind: 'acl', code: 'denied', detail: 'not yours' };
    const extension: WsExtension = {
      beforeRequest: (ctx) => {
        ctx.refuse(refusal);
      },
    };
    const r = relayRig({ d1: house() }, [extension]);
    const client = await r.open();

    await expect(
      r.ask(client, { id: '1', address: 'd1:r1', method: 'SET', payload: { on: true } }),
    ).resolves.toEqual({ re: '1', ok: false, error: refusal });
    expect(r.links.d1.reached('r1')).toEqual([]);
  });

  it('[33 §4] the hooks run on every address, unknown ones too', async () => {
    const before: string[] = [];
    const after: string[] = [];
    const extension: WsExtension = {
      beforeRequest: (ctx) => {
        before.push(ctx.msg.address);
      },
      afterRequest: (ctx) => {
        after.push(ctx.msg.address);
      },
    };
    const r = relayRig({ d1: house(), kv: house() }, [extension]);
    const client = await r.open();
    const addresses = ['d1:r1', 'd1:r1.pin', 'd1:$subscriptions', 'kv:r1', 'nope:r1', '$nothing'];

    for (const address of addresses) await r.ask(client, { address });

    expect(before).toEqual(addresses);
    expect(after).toEqual(addresses);
  });

  it.each<[string, NonNullable<WsExtension['beforeRequest']>]>([
    [
      'throwing',
      () => {
        throw new Error('secret of the hook');
      },
    ],
    ['rejecting', () => Promise.reject(new Error('secret of the hook'))],
  ])(
    '[33 §13] a %s beforeRequest answers internal-error with a ref',
    async (_name, beforeRequest) => {
      const r = relayRig({ d1: house() }, [{ beforeRequest }]);
      const client = await r.open();

      const res = await r.ask(client, {
        address: 'd1:r1',
        method: 'SET',
        payload: { on: true },
      });

      expect(logged(r.log, refOf(res), 'secret of the hook')).toBe(true);
      expect(r.links.d1.reached('r1')).toEqual([]);
      expect(client.closed).toBeNull();
    },
  );

  it('[33 §7] a throwing afterRequest answers internal-error with a ref', async () => {
    const extension: WsExtension = {
      afterRequest: () => {
        throw new Error('secret of the hook');
      },
    };
    const r = relayRig({ d1: house() }, [extension]);
    const client = await r.open();

    const res = await r.ask(client, { address: 'd1:r1' });

    expect(logged(r.log, refOf(res), 'secret of the hook')).toBe(true);
    expect(client.closed).toBeNull();
  });

  it("[29 §11] a driver's internal-error leaves with a ref only, the log holds the detail under it", async () => {
    const error = {
      kind: 'internal-error',
      detail: 'secret of the driver',
      info: { path: '/etc/kapsle' },
    } as const;
    const r = relayRig({
      d1: {
        ...house(),
        answer: (req, at) =>
          at === 'r1'
            ? Promise.resolve({ v: 1, id: req.id, re: req.id, ok: false, error })
            : undefined,
      },
    });
    const client = await r.open();

    const res = await r.ask(client, { address: 'd1:r1' });

    expect(logged(r.log, refOf(res), 'secret of the driver')).toBe(true);
    expect(JSON.stringify(client.received)).not.toContain('secret of the driver');
  });
});
