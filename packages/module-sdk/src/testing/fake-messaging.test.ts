import type { Value } from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import { address, tail, type Address, type Tail } from '../address.js';
import { deadlineFrom } from '../deadline.js';
import { driverId } from '../driver-id.js';
import type { Event, Request, Response } from '../envelope.js';
import { messageId, type MessageId } from '../message-id.js';
import { millis } from '../millis.js';
import { messagingContract } from './contract/messaging-contract.js';
import { FakeClock } from './fake-clock.js';
import { FakeMessaging } from './fake-messaging.js';

const self = driverId('self');
const kv = driverId('kv');
const one = address(kv, tail('DI', '01'));
const all = address(kv, tail('DI', '*'));
const own = address(self, tail('di1'));

messagingContract(() => {
  const clock = new FakeClock();
  const messaging = new FakeMessaging(clock);
  return {
    messaging,
    clock,
    peer: (id, peer) => {
      messaging.peer(id, peer);
    },
    linkDown: (id) => {
      messaging.linkDown(id);
    },
    linkUp: (id) => {
      messaging.linkUp(id);
    },
    privateLinks: (...ids) => {
      messaging.privateLinks(...ids);
    },
    request: (req) => messaging.request(req),
  };
});

function setup(): { clock: FakeClock; messaging: FakeMessaging } {
  const clock = new FakeClock();
  return { clock, messaging: new FakeMessaging(clock) };
}

function ok(req: Request, body: Value): Promise<Response> {
  return Promise.resolve({ v: 1, id: messageId(`re-${req.id}`), re: req.id, ok: true, body });
}

/** Lets what is queued be delivered. No time passes. */
function settle(clock: FakeClock): Promise<void> {
  return clock.advance(millis(0));
}

/** A module whose `CALL` stays in flight until `finish`. */
function pendingCall(messaging: FakeMessaging): {
  id: () => MessageId;
  progress: () => Address;
  finish: () => void;
  response: Promise<Response>;
  seen: Request[];
} {
  const seen: Request[] = [];
  let finish = (): void => undefined;
  messaging.onRequest((req) => {
    seen.push(req);
    return new Promise((resolve) => {
      finish = () => {
        resolve({ v: 1, id: messageId('done'), re: req.id, ok: true, body: null });
      };
    });
  });
  const response = messaging.request({ address: own, method: 'CALL' });
  const id = (): MessageId => {
    const req = seen[0];
    if (req === undefined) throw new Error('the handler got no request');
    return req.id;
  };
  return {
    id,
    progress: () => address(self, tail('$getCallProgress', id())),
    finish: () => {
      finish();
    },
    response,
    seen,
  };
}

describe('FakeMessaging', () => {
  it('[05 §13] privateLinks is the whole list; onLink only for each that changes', () => {
    const { messaging } = setup();
    const [a, b, c] = [driverId('a'), driverId('b'), driverId('c')];
    for (const id of [a, b, c]) messaging.peer(id, (req) => ok(req, null));
    messaging.linkDown(c);
    messaging.privateLinks(a, b);
    const seen: [string, boolean][] = [];
    messaging.onLink((driver, up) => seen.push([driver, up]));

    messaging.privateLinks(b, c);

    expect(seen).toEqual([
      [a, true],
      [c, false],
    ]);
    expect(messaging.links()).toEqual([
      { driver: a, up: true },
      { driver: b, up: true, private: true },
      { driver: c, up: false, private: true },
    ]);
  });

  it('[05 §13] a call to a driver that is not a peer throws, naming the id', async () => {
    const { messaging } = setup();
    const nobody = driverId('nobody');
    const there = address(nobody, tail('a'));

    await expect(async () => messaging.get(there)).rejects.toThrow(/nobody/);
    await expect(async () => messaging.set(there, 1)).rejects.toThrow(/nobody/);
    await expect(async () => await messaging.call(there)).rejects.toThrow(/nobody/);
    await expect(async () => messaging.introspect(nobody)).rejects.toThrow(/nobody/);
  });

  it('[05 §13] a peer that is a plain function answers', async () => {
    const { messaging } = setup();
    messaging.peer(kv, (req) => ok(req, req.method));

    await expect(messaging.get(one)).resolves.toMatchObject({ ok: true, body: 'GET' });
    await expect(messaging.set(one, 1)).resolves.toMatchObject({ ok: true, body: 'SET' });
    await expect(Promise.resolve(messaging.call(one))).resolves.toMatchObject({
      ok: true,
      body: 'CALL',
    });
  });

  it('[05 §13] calls to a link that is down answer link-down', async () => {
    const { messaging } = setup();
    let asked = 0;
    messaging.peer(kv, (req) => {
      asked += 1;
      return ok(req, null);
    });
    messaging.linkDown(kv);
    const down = { ok: false, error: { kind: 'link-down' } };

    await expect(messaging.get(one)).resolves.toMatchObject(down);
    await expect(messaging.set(one, 1)).resolves.toMatchObject(down);
    await expect(Promise.resolve(messaging.call(one))).resolves.toMatchObject(down);
    await expect(messaging.introspect(kv)).resolves.toMatchObject(down);
    expect(asked).toBe(0);
  });

  it('[05 §13] request() goes through the handler given to onRequest', async () => {
    const { messaging } = setup();
    const seen: Request[] = [];
    messaging.onRequest((req) => {
      seen.push(req);
      return ok(req, 42);
    });

    await expect(
      messaging.request({ address: own, method: 'SET', payload: 7, options: { a: true } }),
    ).resolves.toMatchObject({ ok: true, body: 42 });

    expect(seen).toMatchObject([{ v: 1, method: 'SET', payload: 7, options: { a: true } }]);
  });

  it('[05 §4] the handler sees the address without the driver id', async () => {
    const { messaging } = setup();
    const seen: string[] = [];
    messaging.onRequest((req) => {
      seen.push(req.address);
      return ok(req, null);
    });

    await messaging.request({ address: own, method: 'GET' });

    expect(seen).toEqual(['di1']);
  });

  it("[05 §4] the response's re is the request's id, whatever the handler put there", async () => {
    const { messaging } = setup();
    const ids: MessageId[] = [];
    const bogus = messageId('bogus');
    messaging.onRequest((req) => {
      ids.push(req.id);
      return Promise.resolve({ v: 1, id: bogus, re: bogus, ok: true, body: null });
    });

    const res = await messaging.request({ address: own, method: 'GET' });

    expect(ids).toEqual([res.re]);
    expect(res.id).not.toBe(bogus);
  });

  it('[05 §13] events holds what the module emitted, from and address with its id', async () => {
    const clock = new FakeClock();
    const messaging = new FakeMessaging(clock, driverId('onboard'));

    messaging.emit('di1', true);
    messaging.emit('ai.1', 2.5);
    await settle(clock);

    expect(messaging.events).toMatchObject([
      { v: 1, from: 'onboard', address: 'onboard:di1', value: true },
      { v: 1, from: 'onboard', address: 'onboard:ai.1', value: 2.5 },
    ]);
  });

  it('[05 §7.1] the event seq grows with each emit', async () => {
    const { messaging, clock } = setup();

    messaging.emit('di1', true);
    messaging.emit('di2', true);
    messaging.emit('di1', false);
    await settle(clock);

    const seqs = messaging.events.map((event) => event.seq);
    expect(seqs).toHaveLength(3);
    expect(seqs).toEqual([...new Set(seqs)].sort((a, b) => a - b));
  });

  it('[05 §7.1] a first GET that answers an error sends no event', async () => {
    const { messaging, clock } = setup();
    let asked = 0;
    messaging.peer(kv, (req) => {
      asked += 1;
      return Promise.resolve({
        v: 1,
        id: messageId('r'),
        re: req.id,
        ok: false,
        error: { kind: 'unknown-address', detail: 'no such tail' },
      });
    });
    const got: Event[] = [];

    messaging.subscribe(one, (event) => got.push(event));
    await settle(clock);

    expect(asked).toBe(1);
    expect(got).toEqual([]);
  });

  it('[05 §13] onEmit reports live, and its return stops it', async () => {
    const { messaging, clock } = setup();
    const got: [Tail, Value][] = [];
    const stop = messaging.onEmit((changed, value) => got.push([changed, value]));

    messaging.emit('di1', true);
    await settle(clock);
    expect(got).toEqual([['di1', true]]);

    stop();
    messaging.emit('di1', false);
    await settle(clock);
    expect(got).toHaveLength(1);
  });

  it('[05 §13] expand is what onSubscribe got, [pattern] without', () => {
    const { messaging } = setup();
    const pattern = tail('DI', '*');

    expect(messaging.expand(pattern)).toEqual(['DI.*']);

    messaging.onSubscribe(() => [tail('DI', '01'), tail('DI', '02')]);

    expect(messaging.expand(pattern)).toEqual(['DI.01', 'DI.02']);
  });

  it('[05 §13] calls holds every request of the module, in order', async () => {
    const { messaging, clock } = setup();
    messaging.peer(kv, (req) => ok(req, null));
    const deadline = deadlineFrom(clock, millis(100));
    const since = { epoch: 'e', n: 3 };

    await messaging.get(one, deadline, { returnFields: true });
    await messaging.set(one, 5);
    await messaging.call(one, 'x');
    await messaging.introspect(kv, since);

    const origin = { instanceId: 'self', instanceType: 'driver' };
    expect(messaging.calls).toMatchObject([
      { v: 1, method: 'GET', address: one, deadline, options: { returnFields: true }, origin },
      { v: 1, method: 'SET', address: one, payload: 5, deadline: 5000, origin },
      { v: 1, method: 'CALL', address: one, payload: 'x', origin },
      { v: 1, method: 'GET', address: 'kv:$introspect', options: { since }, origin },
    ]);
    expect(new Set(messaging.calls.map((req) => req.id)).size).toBe(4);
  });

  it('[05 §13] there is no coalescing: every emit is delivered', async () => {
    const { messaging, clock } = setup();
    let change: (changed: Tail, value: Value) => void = () => undefined;
    messaging.peer(kv, {
      onRequest: (req) => ok(req, 0),
      onEmit: (listener) => {
        change = listener;
        return () => undefined;
      },
      expand: () => [tail('DI', '01')],
    });
    const got: Value[] = [];
    messaging.subscribe(all, (event) => got.push(event.value));
    await settle(clock);

    for (const value of [1, 2, 3]) change(tail('DI', '01'), value);
    for (const value of [4, 5, 6]) messaging.emit('di1', value);
    await settle(clock);

    expect(got).toEqual([0, 1, 2, 3]);
    expect(messaging.events.map((event) => event.value)).toEqual([4, 5, 6]);
  });

  it('[05 §7.2] call progress is {progress: 0} before the first report', async () => {
    const { messaging, clock } = setup();
    const call = pendingCall(messaging);
    await settle(clock);

    await expect(
      messaging.request({ address: call.progress(), method: 'GET' }),
    ).resolves.toMatchObject({ ok: true, body: { progress: 0 } });
    // The handler never sees the progress address (05 §4).
    expect(call.seen).toHaveLength(1);

    // The same for a call the module makes to a peer.
    messaging.peer(kv, () => new Promise<Response>(() => undefined));
    await expect(messaging.call(one).getProgress()).resolves.toMatchObject({
      ok: true,
      body: { progress: 0 },
    });
  });

  it('[05 §7.2] reportProgress is clamped, read back and sent to a subscriber', async () => {
    const { messaging, clock } = setup();
    const call = pendingCall(messaging);
    await settle(clock);
    const sent: Value[] = [];
    messaging.onEmit((_, value) => sent.push(value));
    const read = (): Promise<Response> =>
      messaging.request({ address: call.progress(), method: 'GET' });

    messaging.reportProgress(call.id(), 0.5, 'half');
    await expect(read()).resolves.toMatchObject({
      body: { progress: 0.5, description: 'half' },
    });
    messaging.reportProgress(call.id(), 7);
    await expect(read()).resolves.toMatchObject({ body: { progress: 1 } });
    messaging.reportProgress(call.id(), -1);
    await expect(read()).resolves.toMatchObject({ body: { progress: 0 } });
    await settle(clock);

    expect(sent).toEqual([
      { progress: 0.5, description: 'half' },
      { progress: 1 },
      { progress: 0 },
    ]);
    expect(messaging.events.map((event) => event.address)).toEqual([
      call.progress(),
      call.progress(),
      call.progress(),
    ]);
  });

  it('[05 §7.2] the progress address answers unknown-address after the Response', async () => {
    const { messaging, clock } = setup();
    const gone = { ok: false, error: { kind: 'unknown-address' } };
    const call = pendingCall(messaging);
    await settle(clock);

    call.finish();
    await call.response;

    await expect(
      messaging.request({ address: call.progress(), method: 'GET' }),
    ).resolves.toMatchObject(gone);

    // The same for a call the module made to a peer.
    messaging.peer(kv, (req) => ok(req, null));
    const made = messaging.call(one);
    await made;
    await expect(made.getProgress()).resolves.toMatchObject(gone);
  });

  it('[05 §4] onLink fires on a change only: a repeated linkDown or linkUp is none', async () => {
    const { messaging, clock } = setup();
    messaging.peer(kv, (req) => ok(req, null));
    const seen: boolean[] = [];
    messaging.onLink((_, up) => seen.push(up));

    messaging.linkUp(kv);
    messaging.linkDown(kv);
    messaging.linkDown(kv);
    messaging.linkUp(kv);
    messaging.linkUp(kv);
    await settle(clock);

    expect(seen).toEqual([false, true]);
  });

  it('[05 §7.1] a subscribe made while the link is down is sent once it is up', async () => {
    const { messaging, clock } = setup();
    let asked = 0;
    messaging.peer(kv, (req) => {
      asked += 1;
      return ok(req, 1);
    });
    messaging.linkDown(kv);
    const got: Value[] = [];

    messaging.subscribe(one, (event) => got.push(event.value));
    await settle(clock);
    expect(asked).toBe(0);
    expect(messaging.listSubscriptions()).toEqual([one]);

    messaging.linkUp(kv);
    await settle(clock);
    expect(got).toEqual([1]);
  });

  it('[05 §7.1] a link replays and delivers its own subscriptions only', async () => {
    const { messaging, clock } = setup();
    const other = driverId('other');
    const gets: string[] = [];
    const changes: ((changed: Tail, value: Value) => void)[] = [];
    for (const id of [kv, other]) {
      messaging.peer(id, {
        onRequest: (req) => {
          gets.push(req.address);
          return ok(req, null);
        },
        onEmit: (listener) => {
          changes.push(listener);
          return () => undefined;
        },
      });
    }
    const there = address(other, tail('DI', '01'));
    const got: Address[] = [];
    messaging.subscribe(one, (event) => got.push(event.address));
    messaging.subscribe(there, (event) => got.push(event.address));
    await settle(clock);

    messaging.linkDown(kv);
    messaging.linkUp(kv);
    await settle(clock);
    expect(gets).toEqual([one, there, one]);

    got.length = 0;
    changes[1]?.(tail('DI', '01'), true);
    await settle(clock);
    expect(got).toEqual([there]);
  });

  it('[05 §7.1] unsubscribe stops an event that is not delivered yet', async () => {
    const { messaging, clock } = setup();
    let change: (changed: Tail, value: Value) => void = () => undefined;
    messaging.peer(kv, {
      onRequest: (req) => ok(req, 0),
      onEmit: (listener) => {
        change = listener;
        return () => undefined;
      },
    });
    const got: Value[] = [];
    messaging.subscribe(one, (event) => got.push(event.value));
    await settle(clock);

    change(tail('DI', '01'), 1);
    messaging.unsubscribe(one);
    await settle(clock);

    expect(got).toEqual([0]);
  });

  it('[05 §13] a stopped onEmit listener gets nothing that is still queued', async () => {
    const { messaging, clock } = setup();
    const got: Value[] = [];
    const stop = messaging.onEmit((_, value) => got.push(value));

    messaging.emit('di1', true);
    stop();
    await settle(clock);

    expect(got).toEqual([]);
  });

  it('[05 §4] a SUBSCRIBE or UNSUBSCRIBE of the consumer never reaches the handler', async () => {
    const { messaging } = setup();
    const methods = ['SUBSCRIBE', 'UNSUBSCRIBE'] as const;
    for (const method of methods) {
      await expect(messaging.request({ address: own, method })).resolves.toMatchObject({
        ok: false,
        error: { kind: 'not-ready' },
      });
    }
    let asked = 0;
    messaging.onRequest((req) => {
      asked += 1;
      return ok(req, null);
    });

    for (const method of methods) {
      await expect(messaging.request({ address: own, method })).resolves.toMatchObject({
        ok: true,
      });
    }
    expect(asked).toBe(0);
  });

  it('[05 §4] $subscriptions is answered without the handler, and is GET only', async () => {
    const { messaging } = setup();
    let asked = 0;
    messaging.onRequest((req) => {
      asked += 1;
      return ok(req, null);
    });
    const subscriptions = address(self, tail('$subscriptions'));

    await expect(
      messaging.request({ address: subscriptions, method: 'GET' }),
    ).resolves.toMatchObject({ ok: true, body: [] });
    await expect(
      messaging.request({ address: subscriptions, method: 'SET', payload: 1 }),
    ).resolves.toMatchObject({ ok: false, error: { kind: 'unsupported-method' } });
    expect(asked).toBe(0);
  });

  it('[05 §6] since is bad-payload anywhere but $introspect', async () => {
    const { messaging } = setup();
    let asked = 0;
    const answer = (req: Request): Promise<Response> => {
      asked += 1;
      return ok(req, null);
    };
    messaging.peer(kv, answer);
    messaging.onRequest(answer);
    const options = { since: { epoch: 'e', n: 1 } };
    const bad = { ok: false, error: { kind: 'bad-payload' } };

    await expect(messaging.get(one, undefined, options)).resolves.toMatchObject(bad);
    await expect(messaging.set(one, 1, undefined, options)).resolves.toMatchObject(bad);
    await expect(
      messaging.request({ address: own, method: 'GET', options }),
    ).resolves.toMatchObject(bad);
    expect(asked).toBe(0);

    const introspect = address(self, tail('$introspect'));
    await expect(
      messaging.request({ address: introspect, method: 'GET', options }),
    ).resolves.toMatchObject({ ok: true });
    expect(asked).toBe(1);
  });

  it('[05 §4] set() carries its options', async () => {
    const { messaging } = setup();
    messaging.peer(kv, (req) => ok(req, null));

    await messaging.set(one, 1, undefined, { returnFields: true });

    expect(messaging.calls).toMatchObject([{ method: 'SET', options: { returnFields: true } }]);
  });

  it('[05 §8] a deadline already passed answers deadline-exceeded', async () => {
    const { messaging, clock } = setup();
    messaging.peer(kv, (req) => ok(req, null));
    const deadline = deadlineFrom(clock, millis(10));
    await clock.advance(millis(10));

    await expect(messaging.get(one, deadline)).resolves.toMatchObject({
      ok: false,
      error: { kind: 'deadline-exceeded' },
    });
  });

  it('[05 §8] an answer after the deadline does not replace deadline-exceeded', async () => {
    const { messaging, clock } = setup();
    let answer = (): void => undefined;
    messaging.peer(
      kv,
      (req) =>
        new Promise((resolve) => {
          answer = () => {
            resolve({ v: 1, id: messageId('late'), re: req.id, ok: true, body: null });
          };
        }),
    );
    const response = messaging.get(one, deadlineFrom(clock, millis(10)));
    await clock.advance(millis(10));

    answer();
    await settle(clock);

    await expect(response).resolves.toMatchObject({
      ok: false,
      error: { kind: 'deadline-exceeded' },
    });
  });

  it('[05 §8] a link that drops with a request in flight answers link-down', async () => {
    const { messaging, clock } = setup();
    messaging.peer(kv, () => new Promise<Response>(() => undefined));
    const response = messaging.get(one);
    await settle(clock);

    messaging.linkDown(kv);

    await expect(response).resolves.toMatchObject({ ok: false, error: { kind: 'link-down' } });
  });

  it('[05 §7.2] each call in flight has its own progress, which is GET only', async () => {
    const { messaging, clock } = setup();
    const ids: MessageId[] = [];
    messaging.onRequest((req) => {
      ids.push(req.id);
      return new Promise<Response>(() => undefined);
    });
    void messaging.request({ address: own, method: 'CALL' });
    void messaging.request({ address: own, method: 'CALL' });
    await settle(clock);
    const [first, second] = ids;
    if (first === undefined || second === undefined) throw new Error('two calls expected');
    const progress = (id: MessageId): Address => address(self, tail('$getCallProgress', id));

    messaging.reportProgress(second, 0.5);

    await expect(
      messaging.request({ address: progress(first), method: 'GET' }),
    ).resolves.toMatchObject({ body: { progress: 0 } });
    await expect(
      messaging.request({ address: progress(second), method: 'GET' }),
    ).resolves.toMatchObject({ body: { progress: 0.5 } });
    await expect(
      messaging.request({ address: progress(first), method: 'SET', payload: 1 }),
    ).resolves.toMatchObject({ ok: false, error: { kind: 'unsupported-method' } });
    expect(ids).toHaveLength(2);
  });

  it('[05 §7.2] reportProgress for a call that is not in flight sends no event', async () => {
    const { messaging, clock } = setup();

    messaging.reportProgress(messageId('nothing'), 0.5);
    await settle(clock);

    expect(messaging.events).toEqual([]);
  });
});
