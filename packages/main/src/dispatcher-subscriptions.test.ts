// Subscription bookkeeping and delivery (05 §7.1, §13), without a socket.
import {
  driverId,
  messageId,
  millis,
  tail,
  type Event,
  type Request,
  type Response,
  type Value,
} from '@kapsle/module-sdk';
import { FakeLogger } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import type { Dispatcher } from './dispatcher.js';
import {
  at,
  consumer,
  device,
  kv,
  ok,
  provider,
  refuse,
  world,
  type World,
} from './testing/dispatcher-fixtures.js';
import { frameOf, written } from './testing/link-frame-fixtures.js';

function failed(kind: string): object {
  return { ok: false, error: { kind } };
}

/** Records what a subscription got as `[address, value]`. */
function recorder() {
  const got: [string, Value][] = [];
  return { got, onEvent: (event: Event) => got.push([event.address, event.value]) };
}

/** A driver `kv` with its device and an api `ws` linked to it, the link up. */
async function pair(values: Readonly<Record<string, Value>> = {}) {
  const w = world();
  const driver = await w.dispatcher('kv', 'driver');
  const dev = device(driver, values);
  const api = await w.dispatcher('ws', 'api', [kv]);
  await w.settle();
  return { w, driver, dev, api };
}

/** A driver `kv` with its device and a consumer the test plays. */
async function served(values: Readonly<Record<string, Value>> = {}) {
  const w = world();
  const driver = await w.dispatcher('kv', 'driver');
  const dev = device(driver, values);
  const ws = await consumer(w);
  return { w, driver, dev, ws };
}

/** A driver `kv` whose handler answers only when the test says, and a consumer the test plays. */
async function held() {
  const w = world();
  const driver = await w.dispatcher('kv', 'driver');
  const reads: (() => void)[] = [];
  driver.messaging.onRequest(
    (req: Request) =>
      new Promise<Response>((resolve) => {
        reads.push(() => {
          void ok(req, 'read').then(resolve);
        });
      }),
  );
  const ws = await consumer(w);
  return {
    w,
    driver,
    ws,
    /** Lets every read so far answer. */
    answer: async () => {
      for (const each of reads.splice(0)) each();
      await w.settle();
    },
  };
}

const home = { v: 1, instanceId: driverId('home'), instanceType: 'driver' } as const;

/** The events that crossed to the consumer of the last joined link. */
function crossed(w: World): unknown[] {
  return written(w.link().accepting).filter(
    (frame) => typeof frame === 'object' && frame !== null && 'seq' in frame,
  );
}

describe('the dispatcher, subscriptions', () => {
  it('[05 §13] SUBSCRIBE and UNSUBSCRIBE before onRequest answer not-ready', async () => {
    const w = world();
    await w.dispatcher('kv', 'driver');
    const ws = await consumer(w);

    await expect(ws.ask('SUBSCRIBE', 'DI.01')).resolves.toMatchObject(failed('not-ready'));
    await expect(ws.ask('UNSUBSCRIBE', 'DI.01')).resolves.toMatchObject(failed('not-ready'));
    expect(ws.events()).toEqual([]);
  });

  it("[05 §13] $subscriptions lists the caller's own, without reaching the handler", async () => {
    const { w, dev, ws } = await served();
    const other = await consumer(w, kv, home);
    await ws.ask('SUBSCRIBE', 'DI.01');
    await ws.ask('SUBSCRIBE', 'DI.*');
    await other.ask('SUBSCRIBE', 'AI.01');

    const mine = await ws.ask('GET', '$subscriptions');
    const theirs = await other.ask('GET', '$subscriptions');

    const body = mine?.ok === true ? mine.body : [];
    expect(body).toHaveLength(2);
    expect(body).toContain('kv:DI.01');
    expect(body).toContain('kv:DI.*');
    expect(theirs).toMatchObject({ ok: true, body: ['kv:AI.01'] });
    expect(dev.seen.map((req) => req.address)).not.toContain('$subscriptions');
  });

  it.each(['$introspect', '$health'])(
    '[05 §13] a subscription to %s reads it from the handler and gets its changes',
    async (reserved) => {
      const { w, dev, api } = await pair({ [reserved]: 'first' });
      const sub = recorder();

      api.messaging.subscribe(at(reserved), sub.onEvent);
      await w.settle();
      dev.set(reserved, 'second');
      await w.settle();

      expect(dev.seen).toMatchObject([{ method: 'GET', address: reserved }]);
      expect(sub.got).toEqual([
        [`kv:${reserved}`, 'first'],
        [`kv:${reserved}`, 'second'],
      ]);
    },
  );

  it('[05 §13] under backpressure only the latest snapshot of an address crosses', async () => {
    const { w, dev, ws } = await served({ 'DI.01': 0 });
    await ws.ask('SUBSCRIBE', 'DI.01');
    const before = ws.events().length;

    ws.socket.block();
    for (const value of [1, 2, 3, 4]) {
      dev.set('DI.01', value);
      await w.settle();
    }
    ws.socket.unblock();
    await w.settle();

    // The first may already be with the socket; nothing superseded while it waited goes out.
    const values = ws
      .events()
      .slice(before)
      .map((event) => event.value);
    expect(values.at(-1)).toBe(4);
    expect(values).not.toContain(2);
    expect(values).not.toContain(3);
  });

  it('[05 §7.1] coalescing is per address: each keeps its latest', async () => {
    const { w, dev, ws } = await served();
    await ws.ask('SUBSCRIBE', 'DI');
    const before = ws.events().length;

    ws.socket.block();
    for (const [changed, value] of [
      ['DI.01', 'a1'],
      ['DI.02', 'b1'],
      ['DI.01', 'a2'],
      ['DI.02', 'b2'],
    ] as const) {
      dev.set(changed, value);
      await w.settle();
    }
    ws.socket.unblock();
    await w.settle();

    const events = ws.events().slice(before);
    const last = new Map(events.map((event) => [event.address, event.value]));
    expect(Object.fromEntries(last)).toEqual({ 'kv:DI.01': 'a2', 'kv:DI.02': 'b2' });
    expect(events.map((event) => event.value)).not.toContain('b1');
  });

  it('[05 §7.1] coalescing is per subscriber: a slow one does not thin out another', async () => {
    const { w, dev, ws: slow } = await served({ 'DI.01': 0 });
    const fast = await consumer(w, kv, home);
    await slow.ask('SUBSCRIBE', 'DI.01');
    await fast.ask('SUBSCRIBE', 'DI.01');

    slow.socket.block();
    for (const value of [1, 2, 3]) {
      dev.set('DI.01', value);
      await w.settle();
    }

    expect(fast.events().map((event) => event.value)).toEqual([0, 1, 2, 3]);

    slow.socket.unblock();
    await w.settle();
    expect(slow.events().at(-1)?.value).toBe(3);
    expect(slow.events().map((event) => event.value)).not.toContain(2);
  });

  it('[05 §13] subscribe on an active address replaces the handler', async () => {
    const { w, dev, api } = await pair({ 'DI.01': false });
    const first = recorder();
    const second = recorder();
    api.messaging.subscribe(at('DI.01'), first.onEvent);
    await w.settle();
    api.messaging.subscribe(at('DI.01'), second.onEvent);
    await w.settle();
    first.got.length = 0;
    second.got.length = 0;

    dev.set('DI.01', true);
    await w.settle();

    expect(first.got).toEqual([]);
    expect(second.got).toEqual([['kv:DI.01', true]]);
    expect(api.messaging.listSubscriptions()).toEqual(['kv:DI.01']);
  });

  it('[05 §13] listSubscriptions() is the want-list, also before the link is up', async () => {
    const w = world();
    const api = await w.dispatcher('ws', 'api', [kv]);
    const sub = recorder();

    api.messaging.subscribe(at('DI.01'), sub.onEvent);
    api.messaging.subscribe(at('DI.02'), sub.onEvent);
    expect(api.messaging.listSubscriptions()).toEqual(['kv:DI.01', 'kv:DI.02']);

    const driver = await w.dispatcher('kv', 'driver');
    device(driver, { 'DI.01': 1, 'DI.02': 2 });
    await w.reconnect();

    expect(sub.got).toEqual([
      ['kv:DI.01', 1],
      ['kv:DI.02', 2],
    ]);
    // What others subscribed on the driver is not the driver's own want-list.
    expect(driver.messaging.listSubscriptions()).toEqual([]);
  });

  it('[05 §13] each tail of expand sends its current value', async () => {
    const { w, driver, dev, api } = await pair({ 'DI.01': false, 'DI.02': true });
    driver.messaging.onSubscribe(() => [tail('DI', '01'), tail('DI', '02')]);
    const sub = recorder();

    api.messaging.subscribe(at('DI.*'), sub.onEvent);
    await w.settle();

    expect(dev.seen.map((req) => [req.method, req.address])).toEqual([
      ['GET', 'DI.01'],
      ['GET', 'DI.02'],
    ]);
    expect(sub.got).toEqual([
      ['kv:DI.01', false],
      ['kv:DI.02', true],
    ]);
  });

  it('[05 §13] without onSubscribe the pattern itself is read', async () => {
    const { w, dev, api } = await pair();

    api.messaging.subscribe(at('DI.*'), () => undefined);
    await w.settle();

    expect(dev.seen.map((req) => req.address)).toEqual(['DI.*']);
  });

  it('[05 §13] one emit under two subscriptions crosses once and calls both handlers', async () => {
    const { w, dev, api } = await pair({ 'DI.01': false });
    const exact = recorder();
    const pattern = recorder();
    api.messaging.subscribe(at('DI.01'), exact.onEvent);
    api.messaging.subscribe(at('DI.*'), pattern.onEvent);
    await w.settle();
    exact.got.length = 0;
    pattern.got.length = 0;
    const before = crossed(w).length;

    dev.set('DI.01', true);
    await w.settle();

    expect(crossed(w)).toHaveLength(before + 1);
    expect(exact.got).toEqual([['kv:DI.01', true]]);
    expect(pattern.got).toEqual([['kv:DI.01', true]]);
  });

  it('[05 §7.1] events are full snapshots at concrete addresses, seq rising per driver', async () => {
    const { w, dev, ws } = await served();
    await ws.ask('SUBSCRIBE', 'DI');
    const before = ws.events().length;

    dev.set('DI.01', { on: true, count: 1 });
    await w.settle();
    dev.set('DI.02', false);
    await w.settle();
    dev.set('DI.01', { on: true, count: 2 });
    await w.settle();

    const events = ws.events().slice(before);
    expect(events).toMatchObject([
      { v: 1, from: 'kv', address: 'kv:DI.01', value: { on: true, count: 1 } },
      { v: 1, from: 'kv', address: 'kv:DI.02', value: false },
      { v: 1, from: 'kv', address: 'kv:DI.01', value: { on: true, count: 2 } },
    ]);
    const seqs = events.map((event) => event.seq);
    expect(seqs).toEqual([...new Set(seqs)].sort((a, b) => a - b));
  });

  it('[05 §7.1] unsubscribe stops the events and the provider forgets it', async () => {
    const { w, dev, api } = await pair({ 'DI.01': false });
    const sub = recorder();
    api.messaging.subscribe(at('DI.01'), sub.onEvent);
    await w.settle();
    await expect(api.messaging.get(at('$subscriptions'))).resolves.toMatchObject({
      body: ['kv:DI.01'],
    });

    api.messaging.unsubscribe(at('DI.01'));
    await w.settle();
    const before = crossed(w).length;
    dev.set('DI.01', true);
    await w.settle();

    expect(api.messaging.listSubscriptions()).toEqual([]);
    expect(crossed(w)).toHaveLength(before);
    expect(sub.got).toEqual([['kv:DI.01', false]]);
    await expect(api.messaging.get(at('$subscriptions'))).resolves.toMatchObject({ body: [] });
  });

  it('[05 §8] UNSUBSCRIBE of an address never subscribed is not-subscribed', async () => {
    const { ws } = await served();

    await expect(ws.ask('UNSUBSCRIBE', 'DI.01')).resolves.toMatchObject(failed('not-subscribed'));
  });

  it('[05 §7.1] a subscription answered with another error sends no event and is logged', async () => {
    const w = world();
    const driver = await w.dispatcher('kv', 'driver');
    // The subscriber's own log: what the driver logs does not count.
    const log = new FakeLogger();
    const api = await w.dispatcher('ws', 'api', [kv], w.clock, log);
    await w.settle();
    let asked = 0;
    driver.messaging.onRequest((req) => {
      asked += 1;
      return refuse(req, 'unknown-address');
    });
    const sub = recorder();

    api.messaging.subscribe(at('DI.99'), sub.onEvent);
    await w.settle();
    await w.reconnect();

    expect(asked).toBe(1);
    expect(sub.got).toEqual([]);
    const about = log.entries.filter((entry) => JSON.stringify(entry).includes('DI.99'));
    expect(about).not.toEqual([]);
  });

  it.each(['unknown-address', 'unsupported-method'] as const)(
    '[05 §7.1] a SUBSCRIBE whose read answers %s comes back with that error',
    async (kind) => {
      const { driver, ws } = await served();
      driver.messaging.onRequest((req) => refuse(req, kind));

      await expect(ws.ask('SUBSCRIBE', 'DI.99')).resolves.toMatchObject(failed(kind));
      expect(ws.events()).toEqual([]);
    },
  );

  /** A device whose reads fail with `kind` while it is down (09 §3.6). */
  function failing(driver: Dispatcher, kind: 'unreachable' | 'timeout' | 'deadline-exceeded') {
    const source = { down: true };
    driver.messaging.onRequest((req) => {
      if (!source.down) return ok(req, 'first');
      // A deadline passes because the handler does not answer.
      if (kind === 'deadline-exceeded') return new Promise<Response>(() => undefined);
      return refuse(req, kind);
    });
    return source;
  }

  it.each(['unreachable', 'timeout', 'deadline-exceeded'] as const)(
    '[05 §7.1] a subscription whose read answers %s gets the later emits',
    async (kind) => {
      const { w, driver, api } = await pair();
      failing(driver, kind);
      const sub = recorder();
      api.messaging.subscribe(at('DI.01'), sub.onEvent);
      // Past the deadline of the read.
      await w.clock.advance(millis(10_000));
      expect(sub.got).toEqual([]);

      driver.messaging.emit('DI.01', 'recovered');
      await w.settle();

      expect(sub.got).toEqual([['kv:DI.01', 'recovered']]);
    },
  );

  it.each(['unreachable', 'timeout', 'deadline-exceeded'] as const)(
    '[05 §7.1] a replaced handler whose read answers %s gets the later emits',
    async (kind) => {
      const { w, driver, api } = await pair();
      const source = failing(driver, kind);
      source.down = false;
      const first = recorder();
      const second = recorder();
      api.messaging.subscribe(at('DI.01'), first.onEvent);
      await w.settle();
      source.down = true;
      api.messaging.subscribe(at('DI.01'), second.onEvent);
      await w.clock.advance(millis(10_000));

      driver.messaging.emit('DI.01', 'recovered');
      await w.settle();

      expect(first.got).toEqual([['kv:DI.01', 'first']]);
      expect(second.got).toEqual([['kv:DI.01', 'recovered']]);
    },
  );

  it('[05 §7.1] a not-ready subscription gets its value once the driver is ready', async () => {
    const w = world();
    const driver = await w.dispatcher('kv', 'driver');
    const api = await w.dispatcher('ws', 'api', [kv]);
    const sub = recorder();
    api.messaging.subscribe(at('DI.01'), sub.onEvent);
    await w.clock.advance(millis(1_000));
    expect(sub.got).toEqual([]);

    driver.messaging.onRequest((req) => ok(req, 'ready'));
    await w.reconnect();

    expect(sub.got).toEqual([['kv:DI.01', 'ready']]);
  });

  it('[05 §7.1] a dropped link takes what the provider knew of it', async () => {
    const { w, dev, ws } = await served({ 'DI.01': false });
    await ws.ask('SUBSCRIBE', 'DI.01');

    ws.socket.drop();
    await w.settle();
    const again = await consumer(w);
    dev.set('DI.01', true);
    await w.settle();

    expect(again.events()).toEqual([]);
    await expect(again.ask('GET', '$subscriptions')).resolves.toMatchObject({ body: [] });
  });

  it('[05 §7.1] a reconnect replays the want-list, and a seq that starts over is no gap', async () => {
    const w = world();
    const kvEnd = provider(w);
    const api = await w.dispatcher('ws', 'api', [kv]);
    const sub = recorder();
    api.messaging.subscribe(at('DI.01'), sub.onEvent);
    api.messaging.subscribe(at('DI.02'), sub.onEvent);
    await w.settle();
    const first = kvEnd.socket();
    kvEnd.event('DI.01', 'before', 100);
    await w.settle();

    first.drop();
    await w.reconnect();

    expect(kvEnd.socket()).not.toBe(first);
    expect(kvEnd.requests()).toMatchObject([
      { method: 'SUBSCRIBE', address: 'kv:DI.01' },
      { method: 'SUBSCRIBE', address: 'kv:DI.02' },
    ]);
    kvEnd.event('DI.01', 'after', 1);
    await w.settle();
    expect(sub.got).toEqual([
      ['kv:DI.01', 'before'],
      ['kv:DI.01', 'after'],
    ]);
  });

  it('[05 §4] onLink(true) fires after the want-list replay is sent', async () => {
    const w = world();
    const kvEnd = provider(w);
    const api = await w.dispatcher('ws', 'api', [kv]);
    api.messaging.subscribe(at('DI.01'), () => undefined);
    await w.settle();
    const sentAtUp: unknown[] = [];
    api.messaging.onLink((_, up) => {
      if (up) sentAtUp.push(...kvEnd.requests());
    });

    kvEnd.socket().drop();
    await w.reconnect();

    expect(sentAtUp).toMatchObject([{ method: 'SUBSCRIBE', address: 'kv:DI.01' }]);
  });

  it('[05 §7.1] a socket that blocks again keeps only the latest snapshot', async () => {
    const { w, dev, ws } = await served({ 'DI.01': 0 });
    await ws.ask('SUBSCRIBE', 'DI.01');
    ws.socket.block();
    dev.set('DI.01', 1);
    await w.settle();
    const before = ws.events().length;

    // Blocked again before the drain of the first block is handled.
    ws.socket.unblock();
    ws.socket.block();
    await w.settle();
    dev.set('DI.01', 2);
    dev.set('DI.01', 3);
    await w.settle();
    expect(ws.events()).toHaveLength(before);

    ws.socket.unblock();
    await w.settle();
    const after = ws.events().slice(before);
    expect(after.map((event) => event.value)).toEqual([3]);
  });

  it('[05 §7.1] unsubscribe drops what waits, but not what another subscription covers', async () => {
    const { w, dev, ws } = await served();
    await ws.ask('SUBSCRIBE', 'DI.01');
    await ws.ask('SUBSCRIBE', 'AI.01');
    ws.socket.block();
    // The first event may go to the blocked socket at once; what is checked waits behind it.
    dev.set('AI.01', 'first');
    dev.set('DI.01', 'dropped');
    dev.set('AI.01', 'kept');
    await w.settle();

    await ws.ask('UNSUBSCRIBE', 'DI.01');
    ws.socket.unblock();
    await w.settle();

    const values = ws.events().map((event) => event.value);
    expect(values).not.toContain('dropped');
    expect(values.at(-1)).toBe('kept');
  });

  it('[05 §7.1] unsubscribe before the current value is read: no event follows', async () => {
    const { w, driver, ws, answer } = await held();
    ws.send('SUBSCRIBE', 'DI.01');
    await w.settle();
    const ended = await ws.ask('UNSUBSCRIBE', 'DI.01');

    await answer();
    driver.messaging.emit('DI.01', 'later');
    await w.settle();

    expect(ended).toMatchObject({ ok: true });
    expect(ws.events()).toEqual([]);
  });

  it('[05 §7.1] a subscription made again while the first is read still gets the value', async () => {
    const { w, ws, answer } = await held();
    ws.send('SUBSCRIBE', 'DI.01');
    ws.send('SUBSCRIBE', 'DI.01');
    await w.settle();

    await answer();

    expect(ws.events().at(-1)).toMatchObject({ address: 'kv:DI.01', value: 'read' });
    ws.send('GET', '$subscriptions', { id: 'list' });
    await w.settle();
    expect(ws.answer('list')).toMatchObject({ ok: true, body: ['kv:DI.01'] });
  });

  it('[05 §7.1] an emit made while the current value is read is not overtaken by it', async () => {
    const { w, driver, ws, answer } = await held();
    ws.send('SUBSCRIBE', 'DI.01');
    await w.settle();
    driver.messaging.emit('DI.01', 'newer');
    await w.settle();

    await answer();

    expect(ws.events().map((event) => event.value)).toEqual(['newer']);
  });

  it.each(['SET', 'CALL'] as const)(
    '[05 §8] %s of $subscriptions is unsupported-method, without reaching the handler',
    async (method) => {
      const { dev, ws } = await served();

      await expect(ws.ask(method, '$subscriptions')).resolves.toMatchObject(
        failed('unsupported-method'),
      );
      expect(dev.seen).toEqual([]);
    },
  );

  it('[05 §4] an onEvent that throws is logged and the other handlers are still called', async () => {
    const { w, dev, api } = await pair({ 'DI.01': 0 });
    const sub = recorder();
    api.messaging.subscribe(at('DI.01'), () => {
      throw new Error('bug');
    });
    api.messaging.subscribe(at('DI.*'), sub.onEvent);
    await w.settle();
    sub.got.length = 0;

    for (const value of [1, 2, 3, 4, 5, 6, 7, 8]) {
      dev.set('DI.01', value);
      await w.settle();
    }

    expect(sub.got.map(([, value]) => value)).toEqual([1, 2, 3, 4, 5, 6, 7, 8]);
    const counts = w.log.entries
      .filter(({ level, fields }) => level === 'error' && 'count' in fields)
      .map(({ fields }) => Number(fields['count']));
    expect(counts[0]).toBe(1);
    expect(counts.length).toBeLessThan(8);
  });

  it('[05 §7.1] a link that drops before a SUBSCRIBE is answered replays it', async () => {
    const w = world();
    const kvEnd = provider(w);
    const api = await w.dispatcher('ws', 'api', [kv]);
    await w.settle();
    api.messaging.subscribe(at('DI.01'), () => undefined);
    await w.settle();
    const first = kvEnd.socket();

    first.drop();
    await w.reconnect();

    expect(kvEnd.socket()).not.toBe(first);
    expect(kvEnd.requests()).toMatchObject([{ method: 'SUBSCRIBE', address: 'kv:DI.01' }]);
  });

  it.each(['not-subscribed', 'internal-error'] as const)(
    '[05 §7.1] an UNSUBSCRIBE answered %s leaves the address out of the want-list',
    async (kind) => {
      const w = world();
      const kvEnd = provider(w);
      const api = await w.dispatcher('ws', 'api', [kv]);
      await w.settle();
      api.messaging.subscribe(at('DI.01'), () => undefined);
      api.messaging.unsubscribe(at('DI.01'));
      await w.settle();
      const sent = kvEnd.requests().find((req) => req.method === 'UNSUBSCRIBE');
      kvEnd.socket().receive(
        frameOf({
          v: 1,
          id: messageId('refusal'),
          re: sent?.id ?? messageId('none'),
          ok: false,
          error: { kind, detail: kind },
        }),
      );
      await w.settle();

      kvEnd.socket().drop();
      await w.reconnect();

      expect(api.messaging.listSubscriptions()).toEqual([]);
      expect(kvEnd.requests()).toEqual([]);
    },
  );

  it('[05 §7.1] a subscription on a driver with no link is kept and logged', async () => {
    const { w, api } = await pair();
    const elsewhere = at('DI.01', driverId('dali'));

    api.messaging.subscribe(elsewhere, () => undefined);

    expect(api.messaging.listSubscriptions()).toEqual([elsewhere]);
    const about = w.log.entries.filter((entry) => JSON.stringify(entry).includes(elsewhere));
    expect(about).not.toEqual([]);
  });

  it('[05 §4] unsubscribe of an address never subscribed changes nothing', async () => {
    const { w, api } = await pair();
    api.messaging.subscribe(at('DI.01'), () => undefined);

    api.messaging.unsubscribe(at('DI.02'));
    await w.settle();

    expect(api.messaging.listSubscriptions()).toEqual(['kv:DI.01']);
  });
});
