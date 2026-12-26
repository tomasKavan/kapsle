// The request path of the dispatcher, on both ends of a link and without a socket (05 §13).
import {
  apiId,
  deadlineFrom,
  driverId,
  messageId,
  millis,
  type DriverId,
  type Request,
  type Response,
} from '@kapsle/module-sdk';
import { FakeClock } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { at, consumer, kv, ok, provider, refuse, world } from './testing/dispatcher-fixtures.js';
import { written } from './testing/link-frame-fixtures.js';

const dali = driverId('dali');

function failed(kind: string): object {
  return { ok: false, error: { kind } };
}

/** A driver `kv` and an api `ws` linked to it, the link up. */
async function pair() {
  const w = world();
  const driver = await w.dispatcher('kv', 'driver');
  const api = await w.dispatcher('ws', 'api', [kv]);
  await w.settle();
  return { w, driver, api };
}

describe('the dispatcher, requests', () => {
  it('[05 §13] GET, SET and CALL before onRequest answer not-ready', async () => {
    const { w, api } = await pair();
    let answers: Response[] = [];

    void Promise.all([
      api.messaging.get(at('DI.01')),
      api.messaging.set(at('DI.01'), true),
      api.messaging.call(at('DI.01')),
    ]).then((all) => (answers = all));
    await w.settle();

    expect(answers).toMatchObject([failed('not-ready'), failed('not-ready'), failed('not-ready')]);
  });

  it('[05 §13] a handler that throws or rejects answers internal-error; nothing rejects', async () => {
    const { driver, api } = await pair();

    driver.messaging.onRequest(() => {
      throw new Error('bug');
    });
    await expect(api.messaging.get(at('DI.01'))).resolves.toMatchObject(failed('internal-error'));

    driver.messaging.onRequest(() => Promise.reject(new Error('bug')));
    await expect(api.messaging.set(at('DI.01'), 1)).resolves.toMatchObject(
      failed('internal-error'),
    );
    await expect(Promise.resolve(api.messaging.call(at('DI.01')))).resolves.toMatchObject(
      failed('internal-error'),
    );
  });

  it('[05 §13] a handler error is logged and counted, not one entry each time', async () => {
    const { w, driver, api } = await pair();
    driver.messaging.onRequest(() => Promise.reject(new Error('bug')));

    for (let i = 0; i < 16; i += 1) await api.messaging.get(at('DI.01'));

    const entries = w.log.entries.filter(({ level }) => level === 'warn' || level === 'error');
    expect(entries.length).toBeGreaterThan(0);
    expect(entries.length).toBeLessThan(16);
    const counts = entries.map(({ fields }) => Number(fields['count']));
    expect(counts[0]).toBe(1);
    expect(Math.max(...counts)).toBeGreaterThanOrEqual(8);
  });

  it.each(['$introspect', '$health'])(
    '[05 §13] a GET of %s reaches the handler like any other address',
    async (reserved) => {
      const { driver, api } = await pair();
      const seen: string[] = [];
      driver.messaging.onRequest((req) => {
        seen.push(req.address);
        return ok(req, 'from the handler');
      });

      await expect(api.messaging.get(at(reserved))).resolves.toMatchObject({
        ok: true,
        body: 'from the handler',
      });
      expect(seen).toEqual([reserved]);
    },
  );

  it('[05 §13] get, set and call send method, payload, options, deadline and origin alike', async () => {
    const w = world();
    const kvEnd = provider(w);
    const api = await w.dispatcher('ws', 'api', [kv]);
    await w.settle();
    const deadline = deadlineFrom(w.clock, millis(300));

    void api.messaging.get(at('a'), deadline, { returnFields: true });
    void api.messaging.set(at('b'), 5, deadline, { returnFields: false });
    void api.messaging.call(at('c'), { x: 1 }, deadline);
    await w.settle();

    const origin = { instanceId: 'ws', instanceType: 'api' };
    const sent = kvEnd.requests();
    expect(sent).toMatchObject([
      { v: 1, method: 'GET', address: 'kv:a', options: { returnFields: true } },
      { v: 1, method: 'SET', address: 'kv:b', payload: 5, options: { returnFields: false } },
      { v: 1, method: 'CALL', address: 'kv:c', payload: { x: 1 } },
    ]);
    expect(sent.map((req) => [req.deadline, req.origin])).toEqual([
      [300, origin],
      [300, origin],
      [300, origin],
    ]);
    expect(new Set(sent.map((req) => req.id)).size).toBe(3);
  });

  it('[05 §13] withClient: get, set and call reach the handler with that origin.client', async () => {
    const w = world();
    const kvEnd = provider(w);
    const api = await w.dispatcher('ws', 'api', [kv]);
    await w.settle();
    const deadline = deadlineFrom(w.clock, millis(300));
    const session = api.messaging.withClient('c1');

    void session.get(at('a'), deadline, { returnFields: true });
    void session.set(at('b'), 5, deadline, { returnFields: false });
    void session.call(at('c'), { x: 1 }, deadline);
    await w.settle();

    const origin = { instanceId: 'ws', instanceType: 'api', client: 'c1' };
    expect(kvEnd.requests()).toMatchObject([
      { method: 'GET', address: 'kv:a', options: { returnFields: true }, deadline: 300 },
      { method: 'SET', address: 'kv:b', payload: 5, options: { returnFields: false } },
      { method: 'CALL', address: 'kv:c', payload: { x: 1 }, deadline: 300 },
    ]);
    expect(kvEnd.requests().map((req) => req.origin)).toEqual([origin, origin, origin]);
  });

  it('[05 §13] the same calls without withClient have no origin.client', async () => {
    const { driver, api } = await pair();
    const origins: Request['origin'][] = [];
    driver.messaging.onRequest((req) => {
      origins.push(req.origin);
      return ok(req, null);
    });
    await api.messaging.withClient('c1').get(at('a'));
    origins.length = 0;

    await api.messaging.get(at('a'));
    await api.messaging.set(at('a'), 1);
    await api.messaging.call(at('a'));

    const origin = { instanceId: 'ws', instanceType: 'api' };
    expect(origins).toEqual([origin, origin, origin]);
  });

  it('[05 §11] origin.client of withClient stays; instanceId and instanceType come from core', async () => {
    const { driver, api } = await pair();
    const origins: Request['origin'][] = [];
    driver.messaging.onRequest((req) => {
      origins.push(req.origin);
      return ok(req, null);
    });

    await api.messaging.withClient('c1').get(at('a'));
    await api.messaging.withClient('c2').get(at('a'));

    expect(origins).toEqual([
      { instanceId: 'ws', instanceType: 'api', client: 'c1' },
      { instanceId: 'ws', instanceType: 'api', client: 'c2' },
    ]);
  });

  it('[05 §13] CallHandle.id is the id the handler sees, also through withClient', async () => {
    const { driver, api } = await pair();
    const seen: string[] = [];
    driver.messaging.onRequest((req) => {
      seen.push(req.id);
      return ok(req, null);
    });

    const own = api.messaging.call(at('a'));
    const session = api.messaging.withClient('c1').call(at('a'));
    const ids = [own.id, session.id];
    await own;
    await session;

    expect(seen).toEqual(ids);
  });

  it('[05 §13] introspect(driverId) is the Request of a hand-built GET of $introspect', async () => {
    const w = world();
    const kvEnd = provider(w);
    const api = await w.dispatcher('ws', 'api', [kv]);
    await w.settle();

    void api.messaging.introspect(kv);
    void api.messaging.get(at('$introspect'));
    await w.settle();

    const [sugar, byHand] = kvEnd.requests();
    expect(sugar).toMatchObject({ method: 'GET', address: 'kv:$introspect' });
    expect({ ...sugar, id: byHand?.id }).toEqual(byHand);
  });

  it('[05 §13] introspect(driverId, since) sets options.since', async () => {
    const w = world();
    const kvEnd = provider(w);
    const api = await w.dispatcher('ws', 'api', [kv]);
    await w.settle();
    const since = { epoch: 'e', n: 3 };

    void api.messaging.introspect(kv, since);
    await w.settle();

    expect(kvEnd.requests()).toMatchObject([
      { method: 'GET', address: 'kv:$introspect', options: { since } },
    ]);
  });

  it('[05 §6] options.since on another address is bad-payload for the handle', async () => {
    const { driver, api } = await pair();
    const seen: Request[] = [];
    driver.messaging.onRequest((req) => {
      seen.push(req);
      return ok(req, null);
    });
    const options = { since: { epoch: 'e', n: 1 } };

    await expect(api.messaging.get(at('DI.01'), undefined, options)).resolves.toMatchObject(
      failed('bad-payload'),
    );
    await expect(api.messaging.set(at('DI.01'), 1, undefined, options)).resolves.toMatchObject(
      failed('bad-payload'),
    );
    expect(seen).toEqual([]);
  });

  it('[05 §6] options.since is valid on a GET of $introspect only, whoever sends it', async () => {
    const w = world();
    const driver = await w.dispatcher('kv', 'driver');
    const seen: Request[] = [];
    driver.messaging.onRequest((req) => {
      seen.push(req);
      return ok(req, null);
    });
    const ws = await consumer(w);
    const options = { since: { epoch: 'e', n: 1 } };
    const bad = failed('bad-payload');

    await expect(ws.ask('GET', 'DI.01', { options })).resolves.toMatchObject(bad);
    await expect(ws.ask('SET', '$introspect', { options, payload: 1 })).resolves.toMatchObject(bad);
    await expect(ws.ask('GET', '$health', { options })).resolves.toMatchObject(bad);
    expect(seen).toEqual([]);

    await expect(ws.ask('GET', '$introspect', { options })).resolves.toMatchObject({ ok: true });
    expect(seen).toMatchObject([{ address: '$introspect', options }]);
  });

  it("[05 §4] the handler sees the tail only, and its response's id and re are overwritten", async () => {
    const w = world();
    const driver = await w.dispatcher('kv', 'driver');
    const bogus = messageId('bogus');
    const seen: string[] = [];
    driver.messaging.onRequest((req) => {
      seen.push(req.address);
      return Promise.resolve({ v: 1, id: bogus, re: bogus, ok: true, body: null });
    });
    const ws = await consumer(w);

    const res = await ws.ask('GET', 'DI.01.debounce', { id: 'mine' });

    expect(seen).toEqual(['DI.01.debounce']);
    expect(res).toMatchObject({ re: 'mine', ok: true });
    expect(res?.id).not.toBe(bogus);
  });

  it('[05 §4] links() and onLink follow the connection of each declared link', async () => {
    const w = world();
    await w.dispatcher('kv', 'driver');
    const api = await w.dispatcher('ws', 'api', [kv, dali]);
    await w.settle();
    expect(api.messaging.links()).toEqual([
      { driver: kv, up: true },
      { driver: dali, up: false },
    ]);
    const changes: [DriverId, boolean][] = [];
    const stop = api.messaging.onLink((driver, up) => changes.push([driver, up]));

    await w.dispatcher('dali', 'driver');
    await w.reconnect();
    w.linkDown(kv);
    await w.settle();

    expect(changes).toEqual([
      [dali, true],
      [kv, false],
    ]);
    expect(api.messaging.links()).toEqual([
      { driver: kv, up: false },
      { driver: dali, up: true },
    ]);

    stop();
    w.linkUp(kv);
    await w.reconnect();
    expect(changes).toHaveLength(2);
  });

  it('[05 §8] while a link is down, its requests answer link-down', async () => {
    const w = world();
    const api = await w.dispatcher('ws', 'api', [kv]);
    await w.settle();
    const down = failed('link-down');

    await expect(api.messaging.get(at('DI.01'))).resolves.toMatchObject(down);
    await expect(api.messaging.set(at('DI.01'), 1)).resolves.toMatchObject(down);
    await expect(Promise.resolve(api.messaging.call(at('DI.01')))).resolves.toMatchObject(down);
    await expect(api.messaging.introspect(kv)).resolves.toMatchObject(down);
  });

  it('[05 §8] a link that drops with a call in flight answers link-down', async () => {
    const { w, driver, api } = await pair();
    driver.messaging.onRequest(() => new Promise<Response>(() => undefined));
    let answer: Response | undefined;
    void api.messaging.call(at('run')).then((res) => (answer = res));
    await w.settle();
    expect(answer).toBeUndefined();

    w.linkDown(kv);
    await w.settle();

    expect(answer).toMatchObject(failed('link-down'));
  });

  it('[05 §8] an address on a driver with no link answers unknown-address', async () => {
    const { api } = await pair();
    const unknown = failed('unknown-address');

    await expect(api.messaging.get(at('a', dali))).resolves.toMatchObject(unknown);
    await expect(api.messaging.set(at('a', dali), 1)).resolves.toMatchObject(unknown);
    await expect(Promise.resolve(api.messaging.call(at('a', dali)))).resolves.toMatchObject(
      unknown,
    );
    await expect(api.messaging.introspect(dali)).resolves.toMatchObject(unknown);
  });

  it('[05 §11] origin comes from the hello frame; a claimed one is ignored, client kept', async () => {
    const w = world();
    const driver = await w.dispatcher('kv', 'driver');
    const origins: Request['origin'][] = [];
    driver.messaging.onRequest((req) => {
      origins.push(req.origin);
      return ok(req, null);
    });
    const ws = await consumer(w);
    const home = await consumer(w, kv, {
      v: 1,
      instanceId: driverId('home'),
      instanceType: 'driver',
    });
    const claimed = { instanceId: apiId('admin'), instanceType: 'api', client: 'c1' } as const;

    await ws.ask('GET', 'a', { origin: claimed });
    await home.ask('GET', 'a', { origin: claimed });
    await home.ask('GET', 'a');

    expect(origins).toEqual([
      { instanceId: 'ws', instanceType: 'api', client: 'c1' },
      { instanceId: 'home', instanceType: 'driver', client: 'c1' },
      { instanceId: 'home', instanceType: 'driver' },
    ]);
  });

  it("[05 §11] a deadline crosses as the time left and is rebuilt on the receiver's clock", async () => {
    const w = world();
    const driverClock = new FakeClock(millis(7_000_000));
    const driver = await w.dispatcher('kv', 'driver', [], driverClock);
    const seen: number[] = [];
    driver.messaging.onRequest((req) => {
      seen.push(req.deadline);
      return refuse(req, 'unreachable');
    });
    const api = await w.dispatcher('ws', 'api', [kv]);
    await w.clock.advance(millis(1_000));
    const deadline = deadlineFrom(w.clock, millis(300));
    await w.clock.advance(millis(100));

    await api.messaging.get(at('DI.01'), deadline);

    expect(seen).toEqual([7_000_200]);
    expect(written(w.link().connecting).at(-1)).toMatchObject({ deadline: 200 });
  });

  it('[05 §8] a deadline that has already passed answers deadline-exceeded', async () => {
    const { w, api } = await pair();
    const passed = deadlineFrom(w.clock, millis(100));
    await w.clock.advance(millis(100));

    await expect(api.messaging.get(at('DI.01'), passed)).resolves.toMatchObject(
      failed('deadline-exceeded'),
    );
  });

  it('[05 §8] a request that arrives with no time left answers deadline-exceeded', async () => {
    const w = world();
    const driver = await w.dispatcher('kv', 'driver');
    driver.messaging.onRequest((req) => ok(req, null));
    const ws = await consumer(w);

    await expect(ws.ask('GET', 'DI.01', { deadline: 0 })).resolves.toMatchObject(
      failed('deadline-exceeded'),
    );
  });

  it('[05 §4] an onLink callback that throws is logged and the others still hear', async () => {
    const { w, api } = await pair();
    const changes: boolean[] = [];
    api.messaging.onLink(() => {
      throw new Error('bug');
    });
    api.messaging.onLink((_, up) => changes.push(up));

    for (let i = 0; i < 4; i += 1) {
      w.linkDown(kv);
      await w.settle();
      w.linkUp(kv);
      await w.reconnect();
    }

    expect(changes).toEqual([false, true, false, true, false, true, false, true]);
    const counts = w.log.entries
      .filter(({ level, fields }) => level === 'error' && 'count' in fields)
      .map(({ fields }) => Number(fields['count']));
    expect(counts[0]).toBe(1);
    expect(counts.length).toBeLessThan(8);
  });

  it('[05 §12] closing a driver answers a call in flight with link-down', async () => {
    const { w, driver, api } = await pair();
    driver.messaging.onRequest(() => new Promise<Response>(() => undefined));
    let answer: Response | undefined;
    void api.messaging.call(at('run')).then((res) => (answer = res));
    await w.settle();

    await driver.close();
    await w.settle();

    expect(answer).toMatchObject(failed('link-down'));
    expect(api.messaging.links()).toEqual([{ driver: kv, up: false }]);
  });

  it('[05 §12] close ends the requests and the links of the instance itself', async () => {
    const { w, driver, api } = await pair();
    driver.messaging.onRequest(() => new Promise<Response>(() => undefined));
    let answer: Response | undefined;
    void api.messaging.get(at('DI.01')).then((res) => (answer = res));
    await w.settle();

    await api.close();
    await w.settle();

    expect(answer).toMatchObject(failed('link-down'));
    expect(w.link().accepting.closed).toBe(true);
  });
});
