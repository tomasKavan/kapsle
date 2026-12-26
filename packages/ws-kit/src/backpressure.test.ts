import type { FixtureDevice, FixtureDriver } from '@kapsle/driver-kit/testing';
import { tail } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

import type { FakeWireClient } from './testing/fake-wire-client.js';
import { house, relayRig, vault } from './testing/relay-fixtures.js';
import type { Backpressure } from './testing/session-host-fixtures.js';
import { events, eventsAt, mark, subscribe } from './testing/subscription-fixtures.js';
import type { WsExtension } from './ws-extension.js';

const level = 'd1:r1.level';

/** A session that reads, subscribed to `r1.level`, on a house. */
async function subscribed(backpressure?: Backpressure, extensions: readonly WsExtension[] = []) {
  const home = house();
  const r = relayRig({ d1: home }, extensions, undefined, backpressure);
  const client = await r.open();
  await subscribe(r, client, level);
  const set = async (...values: number[]): Promise<void> => {
    for (const value of values) {
      home.devices.r1.set('level', value);
      await r.settle();
    }
  };
  return { r, client, set };
}

const values = (client: FakeWireClient, from: number, address = level) =>
  eventsAt(client, address, from).map(({ value }) => value);

describe('backpressure', () => {
  it('[33 §6.3] under highWaterBytes every event goes out', async () => {
    const { client, set } = await subscribed();
    const from = mark(client);
    client.pause();

    await set(1, 2, 3);
    client.resume();

    expect(values(client, from)).toEqual([1, 2, 3]);
  });

  it('[33 §6.3] above it one event per address waits, the newest, sent once the buffer drains', async () => {
    let devices: FixtureDevice<(typeof vault)['fields']>[] = [];
    const bind = (driver: FixtureDriver): void => {
      devices = ['r1', 'r2'].map((at) =>
        driver.bind(tail(at), vault, { '@': { on: false }, level: 0, pin: '1234' }),
      );
    };
    const r = relayRig({ d1: { bind } }, [], undefined, { highWaterBytes: 1 });
    const client = await r.open();
    await subscribe(r, client, level, 'd1:r2.level');
    const from = mark(client);
    client.pause();

    const [one, two] = devices;
    for (const value of [1, 2, 3, 4]) one?.set('level', value);
    for (const value of [5, 6]) two?.set('level', value);
    await r.settle();
    client.resume();
    await r.settle();

    // the first filled the buffer
    expect(values(client, from)).toEqual([1, 4]);
    expect(values(client, from, 'd1:r2.level')).toEqual([6]);
    expect(events(client, from)).toHaveLength(3);
  });

  it('[33 §6.3] per session: a slow client does not hold back another', async () => {
    const { r, client: slow, set } = await subscribed({ highWaterBytes: 1 });
    const quick = await r.open();
    await subscribe(r, quick, level);
    const fromSlow = mark(slow);
    const fromQuick = mark(quick);
    slow.pause();

    await set(1, 2, 3);
    expect(values(quick, fromQuick)).toEqual([1, 2, 3]);
    slow.resume();
    await r.settle();

    expect(values(slow, fromSlow)).toEqual([1, 3]);
  });

  it('[33 §6.3] responses are written above the mark, never replaced, and count to the buffer', async () => {
    const { r, client, set } = await subscribed({ highWaterBytes: 20 });
    const from = mark(client);
    client.pause();

    client.send({ id: 'a', address: level, method: 'GET' });
    await r.settle();
    client.send({ id: 'b', address: level, method: 'GET' });
    await r.settle();
    await set(1, 2, 3);
    client.resume();
    await r.settle();

    // the responses filled the buffer, so no event was written at once
    expect(client.received.slice(from)).toMatchObject([
      { re: 'a', ok: true, body: 7 },
      { re: 'b', ok: true, body: 7 },
      { address: level, value: 3 },
    ]);
    expect(client.received.slice(from)).toHaveLength(3);
  });

  it('[33 §11] above the mark for stallMs: 4429, also from responses alone', async () => {
    const stalled = { highWaterBytes: 1, stallMs: 1000 };
    const byEvent = await subscribed(stalled);
    byEvent.client.pause();
    await byEvent.set(1);

    await byEvent.r.advance(999);
    expect(byEvent.client.closed).toBeNull();
    await byEvent.r.advance(1);
    expect(byEvent.client.closed).toMatchObject({ code: 4429 });

    const byResponse = await subscribed(stalled);
    byResponse.client.pause();
    byResponse.client.send({ id: 'a', address: level, method: 'GET' });
    await byResponse.r.advance(999);
    expect(byResponse.client.closed).toBeNull();
    await byResponse.r.advance(1);
    expect(byResponse.client.closed).toMatchObject({ code: 4429 });
  });

  it('[33 §11] drained before stallMs: stays open, and the time starts anew', async () => {
    const { r, client, set } = await subscribed({ highWaterBytes: 1, stallMs: 1000 });
    client.pause();
    await set(1);
    await r.advance(999);
    client.resume();
    await r.advance(5000);
    expect(client.closed).toBeNull();

    client.pause();
    await set(2);
    await r.advance(999);
    expect(client.closed).toBeNull();
    await r.advance(1);
    expect(client.closed).toMatchObject({ code: 4429 });
  });

  it('[33 §11] by default 1 MiB and 30 000 ms', async () => {
    const pad = 'x'.repeat(400 * 1024);
    const padded: WsExtension = {
      onPush: (_, push) => ({ ...push, value: { v: push.value ?? null, pad } }),
    };
    const { r, client, set } = await subscribed(undefined, [padded]);
    const from = mark(client);
    client.pause();

    // three of them pass 1 MiB
    await set(1, 2, 3, 4, 5);
    await r.advance(29_999);
    expect(client.closed).toBeNull();
    client.resume();
    await r.settle();
    const numbered = z.looseObject({ v: z.number() });
    expect(events(client, from).map(({ value }) => numbered.parse(value).v)).toEqual([1, 2, 3, 5]);

    client.pause();
    await set(6, 7, 8);
    await r.advance(29_999);
    expect(client.closed).toBeNull();
    await r.advance(1);
    expect(client.closed).toMatchObject({ code: 4429 });
  });
});
