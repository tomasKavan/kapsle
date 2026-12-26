import type { WireResponse } from '@kapsle/client';
import { driverId } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { handMade, house, relayRig } from './testing/relay-fixtures.js';
import { deferred } from './testing/session-host-fixtures.js';
import {
  events,
  eventsAt,
  internal,
  mark,
  send,
  subscribe,
} from './testing/subscription-fixtures.js';
import type { WsExtension } from './ws-extension.js';

/** Matches a refused response of this `kind`. */
function refused(kind: string): unknown {
  const error: unknown = expect.objectContaining({ kind });
  return expect.objectContaining({ ok: false, error });
}

const ok: unknown = expect.objectContaining({ ok: true, body: null });
const unknownAddress = refused('unknown-address');
const level = 'd1:r1.level';

const code = (res: WireResponse): unknown => (res.ok ? 'ok' : res.error);
const tooMany = { kind: 'ws', code: 'too-many-subscriptions' };

describe('subscribe', () => {
  it('[33 §6.1] SUBSCRIBE answers ok with body null, then the current value follows', async () => {
    const r = relayRig({ d1: house() });
    const first = await r.open();
    const second = await r.open();

    for (const client of [first, second]) {
      const from = mark(client);
      client.send({ id: '1', address: level, method: 'SUBSCRIBE' });
      await r.settle();

      expect(client.received[from]).toEqual({ re: '1', ok: true, body: null });
      expect(eventsAt(client, level, from)[0]).toMatchObject({ value: 7 });
    }
    // the internal subscription is there already, so only the api's own read can bring this one
    expect(events(second)).toEqual([{ address: level, value: 7 }]);
  });

  it('[33 §6.1] two sessions, one address: one internal subscription, gone with the last', async () => {
    const home = house();
    const r = relayRig({ d1: home });
    const a = await r.open();
    const b = await r.open();
    const c = await r.open();

    await subscribe(r, a, level);
    await subscribe(r, b, level);
    await subscribe(r, c, level);
    expect(internal(r.messaging)).toEqual([level]);

    await send(r, a, 'UNSUBSCRIBE', level);
    c.close();
    await r.settle();
    expect(internal(r.messaging)).toEqual([level]);

    const from = mark(b);
    home.devices.r1.set('level', 8);
    await r.settle();
    expect(eventsAt(b, level, from)).toMatchObject([{ value: 8 }]);

    await send(r, b, 'UNSUBSCRIBE', level);
    expect(internal(r.messaging)).toEqual([]);
  });

  it('[05 §7.1] a second SUBSCRIBE of one address counts once, one UNSUBSCRIBE ends it', async () => {
    const home = house();
    const r = relayRig({ d1: home }, [], { maxSubscriptions: 2 });
    const client = await r.open();

    // the third would be above the limit, had the second counted
    await subscribe(r, client, level, level, 'd1:$unreachable');
    const from = mark(client);
    home.devices.r1.set('level', 8);
    await r.settle();
    expect(eventsAt(client, level, from)).toHaveLength(1);

    await send(r, client, 'UNSUBSCRIBE', 'd1:$unreachable');
    await send(r, client, 'UNSUBSCRIBE', level);

    expect(internal(r.messaging)).toEqual([]);
  });

  it('[05 §8] UNSUBSCRIBE answers ok and ends the events; of nothing subscribed, not-subscribed', async () => {
    const home = house();
    const r = relayRig({ d1: home });
    const a = await r.open();
    const b = await r.open();
    await subscribe(r, a, level);

    await expect(send(r, b, 'UNSUBSCRIBE', level)).resolves.toEqual(refused('not-subscribed'));
    await expect(send(r, a, 'UNSUBSCRIBE', level)).resolves.toEqual(ok);
    const from = mark(a);
    home.devices.r1.set('level', 8);
    await r.settle();

    expect(events(a, from)).toEqual([]);
    await expect(send(r, a, 'UNSUBSCRIBE', level)).resolves.toEqual(refused('not-subscribed'));
  });

  it('[33 §6.1] above maxSubscriptions: ws/too-many-subscriptions, per session, UNSUBSCRIBE frees a slot', async () => {
    const r = relayRig({ d1: house() }, [], { maxSubscriptions: 2 });
    const a = await r.open();
    const b = await r.open();
    await subscribe(r, a, level, 'd1:r1');

    expect(code(await send(r, a, 'SUBSCRIBE', 'd1:$unreachable'))).toEqual(tooMany);
    expect(internal(r.messaging)).toEqual(['d1:r1', level]);

    await subscribe(r, b, 'd1:$unreachable', level);
    await send(r, a, 'UNSUBSCRIBE', level);
    await subscribe(r, a, 'd1:$unreachable');
  });

  it('[33 §5] SUBSCRIBE of what is not there for a client is unknown-address', async () => {
    const r = relayRig({ d1: house(), kv: house(), auth: house(), handmade: handMade });
    r.messaging.privateLinks(driverId('auth'));
    const client = await r.open();
    const addresses = [
      'kv:r1',
      'auth:r1',
      'handmade:r1',
      'nope:r1',
      '$nothing',
      'd1:r1.pin',
      'd1:r1.wipe',
      'd1:nothing',
      'd1:$nothing',
    ];

    for (const address of addresses) {
      await expect(send(r, client, 'SUBSCRIBE', address), address).resolves.toEqual(unknownAddress);
    }
    expect(internal(r.messaging)).toEqual([]);
    await subscribe(r, client, 'd1:r1');
  });

  it('[33 §13] SUBSCRIBE and UNSUBSCRIBE pass on $introspect, $unreachable and $health only', async () => {
    const r = relayRig({
      d1: {
        ...house(),
        // driver-kit binds nothing at `$health`
        answer: (req, at) =>
          at === '$health'
            ? Promise.resolve({ v: 1, id: req.id, re: req.id, ok: true, body: 'fine' })
            : undefined,
      },
    });
    const client = await r.open();

    for (const address of ['d1:$introspect', 'd1:$unreachable', 'd1:$health']) {
      await expect(send(r, client, 'SUBSCRIBE', address), address).resolves.toEqual(ok);
      expect(eventsAt(client, address).length, address).toBeGreaterThan(0);
      await expect(send(r, client, 'UNSUBSCRIBE', address), address).resolves.toEqual(ok);
    }
    for (const address of ['d1:$refs', 'd1:$subscriptions']) {
      for (const method of ['SUBSCRIBE', 'UNSUBSCRIBE'] as const) {
        await expect(send(r, client, method, address), address).resolves.toEqual(unknownAddress);
      }
    }
    expect(internal(r.messaging)).toEqual([]);
  });

  it('[33 §7] a SUBSCRIBE that beforeRequest refuses registers nothing', async () => {
    const refusal = { kind: 'acl', code: 'denied' };
    const extension: WsExtension = {
      beforeRequest: (ctx) => {
        if (ctx.msg.method === 'SUBSCRIBE') ctx.refuse(refusal);
      },
    };
    const home = house();
    const r = relayRig({ d1: home }, [extension]);
    const client = await r.open();

    expect(code(await send(r, client, 'SUBSCRIBE', level))).toEqual(refusal);
    home.devices.r1.set('level', 8);
    await r.settle();

    expect(events(client)).toEqual([]);
    expect(internal(r.messaging)).toEqual([]);
    await expect(send(r, client, 'UNSUBSCRIBE', level)).resolves.toEqual(refused('not-subscribed'));
  });

  it('[33 §6.1] a session that ends while its SUBSCRIBE is in the hooks leaves nothing; stop drops all', async () => {
    let wait: Promise<void> | undefined;
    const extension: WsExtension = { beforeRequest: () => wait };
    const r = relayRig({ d1: house() }, [extension]);
    const gone = await r.open();
    const stays = await r.open();
    const hooks = deferred();
    wait = hooks.promise;

    gone.send({ id: '1', address: level, method: 'SUBSCRIBE' });
    await r.settle();
    gone.close();
    await r.settle();
    hooks.resolve();
    wait = undefined;
    await r.settle();
    expect(internal(r.messaging)).toEqual([]);

    await subscribe(r, stays, level, 'd1:r1');
    expect(internal(r.messaging)).toEqual(['d1:r1', level]);
    await r.host.stop();

    expect(r.messaging.listSubscriptions()).toEqual([]);
  });

  it('[33 §6.1] SUBSCRIBE while the driver is not ready: ok, the value follows, never a forbidden one', async () => {
    const r = relayRig({ d1: { ...house(), down: true } });
    const client = await r.open();

    await expect(send(r, client, 'SUBSCRIBE', level)).resolves.toEqual(ok);
    // the api cannot know yet that this field is forbidden
    await send(r, client, 'SUBSCRIBE', 'd1:r1.pin');
    expect(events(client).filter((event) => event.value !== undefined)).toEqual([]);

    r.messaging.linkUp(driverId('d1'));
    await r.settle();

    expect(eventsAt(client, level).at(-1)).toMatchObject({ value: 7 });
    expect(eventsAt(client, 'd1:r1.pin').filter((event) => event.value !== undefined)).toEqual([]);
    expect(JSON.stringify(events(client))).not.toContain('1234');
  });
});
