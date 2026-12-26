import type { FixtureDevice } from '@kapsle/driver-kit/testing';
import { driverId, messageId, tail, type Request, type Response } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { house, relayRig, vault } from './testing/relay-fixtures.js';
import { deferred } from './testing/session-host-fixtures.js';
import {
  events,
  eventsAt,
  internal,
  mark,
  respawn,
  send,
  subscribe,
  vaults,
} from './testing/subscription-fixtures.js';

const D1 = driverId('d1');
const level = 'd1:r1.level';

const lastLinks = (frames: ReturnType<typeof events>) => frames.at(-1)?.value;

describe('driver loss and return', () => {
  it('[29 §7] link down: $links says down, nothing else is served for the driver', async () => {
    const home = house();
    const r = relayRig({ d1: home });
    const first = await r.open();
    const second = await r.open();
    await subscribe(r, first, '$links', level);
    const from = mark(first);

    r.messaging.linkDown(D1);
    await r.settle();
    home.devices.r1.set('level', 8);
    await r.settle();

    expect(events(first, from).map(({ address }) => address)).toEqual(['$links']);
    expect(lastLinks(events(first, from))).toEqual([{ driver: 'd1', up: false }]);

    await subscribe(r, second, level);
    expect(events(second).filter(({ value }) => value !== undefined)).toEqual([]);
    await expect(send(r, first, 'GET', level)).resolves.toMatchObject({ ok: false });
  });

  it('[29 §7] link up: a fresh read without seq per subscription, also each field of a pattern', async () => {
    // how many of the next reads of a tail fail
    const failing = new Map<string, number>();
    let devices: Parameters<ReturnType<typeof vaults>>[0] | undefined;
    const r = relayRig({
      d1: {
        bind: (driver) => {
          devices = driver;
          vaults({ r1: 1, r2: 2, r3: 3 })(driver);
        },
        answer: (req, at) => {
          const left = failing.get(at) ?? 0;
          if (left === 0) return undefined;
          failing.set(at, left - 1);
          const error = { kind: 'unreachable', detail: 'not yet' } as const;
          return Promise.resolve({ v: 1, id: req.id, re: req.id, ok: false, error });
        },
      },
    });
    const pattern = await r.open();
    const exact = await r.open();
    await subscribe(r, pattern, 'd1:*.level');
    await subscribe(r, exact, 'd1:r3');
    expect(devices).toBeDefined();
    r.messaging.linkDown(D1);
    await r.settle();
    const fromPattern = mark(pattern);
    const fromExact = mark(exact);
    // the replay of the want-list goes first and fails here, so what arrives is the api's own read
    failing.set('r1.level', 1);
    failing.set('r2.level', 1);
    failing.set('r3.level', 2);
    failing.set('r3', 1);

    r.messaging.linkUp(D1);
    await r.settle();

    const values = (got: ReturnType<typeof events>) =>
      Object.fromEntries(got.map((event) => [event.address, event.value]));
    expect(values(events(pattern, fromPattern))).toEqual({
      'd1:r1.level': 1,
      'd1:r2.level': 2,
      'd1:r3.level': 3,
    });
    expect(values(events(exact, fromExact))).toEqual({
      'd1:r3': { on: false },
      'd1:r3.level': 3,
    });
    for (const got of [events(pattern, fromPattern), events(exact, fromExact)]) {
      expect(got.filter(({ seq }) => seq !== undefined)).toEqual([]);
    }
  });

  it('[29 §7] events after a return go out although seq started again', async () => {
    const home = house();
    const r = relayRig({ d1: home });
    const client = await r.open();
    await subscribe(r, client, level);
    for (const value of [8, 9, 10, 11, 12]) home.devices.r1.set('level', value);
    await r.settle();
    const before = eventsAt(client, level).at(-1)?.seq ?? 0;

    r.messaging.linkDown(D1);
    await r.settle();
    const next = house();
    respawn(r.messaging, 'd1', (driver) => next.bind?.(driver));
    await r.settle();
    const from = mark(client);
    next.devices.r1.set('level', 21);
    await r.settle();

    expect(events(client, from)).toMatchObject([{ address: level, value: 21 }]);
    expect(events(client, from)[0]?.seq).toBeLessThan(before);
  });

  it('[29 §11] a write in flight answers link-down and is not sent again', async () => {
    const reply = deferred();
    let writes = 0;
    const r = relayRig({
      d1: {
        ...house(),
        answer: (req: Request): Promise<Response> | undefined => {
          if (req.method !== 'SET') return undefined;
          writes += 1;
          return reply.promise.then((): Response => ({
            v: 1,
            id: messageId('late'),
            re: req.id,
            ok: true,
            body: true,
          }));
        },
      },
    });
    const client = await r.open();
    await subscribe(r, client, '$links', 'd1:r1');

    client.send({ id: 'w', address: 'd1:r1', method: 'SET', payload: { on: true } });
    await r.settle();
    r.messaging.linkDown(D1);
    await r.settle();
    r.messaging.linkUp(D1);
    reply.resolve();
    await r.settle();

    const error: unknown = expect.objectContaining({ kind: 'link-down' });
    expect(client.received).toContainEqual({ re: 'w', ok: false, error });
    expect(writes).toBe(1);
  });

  it('[29 §7] a driver back with a changed table: reads and events follow the new one', async () => {
    const r = relayRig({ d1: { bind: vaults({ r1: 1 }) } });
    const client = await r.open();
    await subscribe(r, client, 'd1:*.level', level);

    r.messaging.linkDown(D1);
    await r.settle();
    const from = mark(client);
    let r2: FixtureDevice<(typeof vault)['fields']> | undefined;
    respawn(r.messaging, 'd1', (driver) => {
      r2 = driver.bind(tail('r2'), vault, { '@': { on: false }, level: 42, pin: '1234' });
    });
    await r.settle();

    expect(eventsAt(client, 'd1:r2.level', from).at(-1)).toMatchObject({ value: 42 });
    expect(internal(r.messaging)).toEqual(['d1:*.level']);
    await expect(send(r, client, 'GET', level)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'unknown-address' },
    });

    const later = mark(client);
    r2?.set('level', 43);
    await r.settle();
    expect(events(client, later)).toMatchObject([{ address: 'd1:r2.level', value: 43 }]);
    expect(events(client, later)).toHaveLength(1);
  });
});
