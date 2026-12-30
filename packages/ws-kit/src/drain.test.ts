import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import type { Control, Method, Value } from '@kapsle/client';
import { apiId } from '@kapsle/module-sdk';
import { FakeLogger } from '@kapsle/module-sdk/testing';
import { describe, expect, it, onTestFinished, vi } from 'vitest';

import { createSessionHost } from './create-session-host.js';
import type { SessionHost } from './session-host.js';
import { at, extensionRig } from './testing/extension-fixtures.js';
import type { FakeWireClient } from './testing/fake-wire-client.js';
import { house, linkDrivers, relayRig, responses } from './testing/relay-fixtures.js';
import { deferred, drive, rig, type Rig } from './testing/session-host-fixtures.js';
import { eventsAt, internal, mark, subscribe } from './testing/subscription-fixtures.js';
import type { WsExtension } from './ws-extension.js';

const level = 'd1:r1.level';

/** `host.drain()`, and whether it has resolved. */
function draining(host: SessionHost): { readonly done: boolean; readonly promise: Promise<void> } {
  let done = false;
  const promise = host.drain().then(() => {
    done = true;
  });
  // the test awaits it later
  promise.catch(() => undefined);
  return {
    get done() {
      return done;
    },
    promise,
  };
}

/** Drains a host with nothing in flight. */
async function drained(r: Rig): Promise<void> {
  const drain = draining(r.host);
  await r.settle();
  await drain.promise;
}

/** A `GET` of `address` that may take `timeoutMs`; does not wait for the response. */
function get(client: FakeWireClient, id: string, address = level): void {
  client.send({ id, address, method: 'GET', timeoutMs: 10_000 });
}

const notReady = (re: string): unknown => ({ re, ok: false, error: { kind: 'not-ready' } });

describe('drain: requests', () => {
  it('[33 §13] a new request → not-ready; no hook runs, the driver sees nothing', async () => {
    const beforeRequest = vi.fn();
    const afterRequest = vi.fn();
    const r = relayRig({ d1: house() }, [{ beforeRequest, afterRequest }]);
    const client = await r.open();
    await drained(r);
    const seen = r.links.d1.requests.length;

    get(client, '1');
    await r.settle();

    expect(responses(client, '1')).toMatchObject([notReady('1')]);
    expect(beforeRequest).not.toHaveBeenCalled();
    expect(afterRequest).not.toHaveBeenCalled();
    expect(r.links.d1.requests).toHaveLength(seen);
  });

  it('[33 §2.1] not-ready also for SUBSCRIBE, $links, an extension address and $upload', async () => {
    const dir = await mkdtemp(path.join(tmpdir(), 'ws-drain-'));
    onTestFinished(() => rm(dir, { recursive: true, force: true }));
    const onApiRequest = vi.fn(() => Promise.resolve('own'));
    const extension: WsExtension = {
      apiAddresses: [{ pattern: '$ext.ext0.x', methods: ['GET'] }],
      onApiRequest,
    };
    const { clock, messaging, links } = linkDrivers({ d1: house() });
    const log = new FakeLogger();
    const host = createSessionHost({
      apiId: apiId('ws'),
      kapsleVersion: '1.2.3',
      messaging,
      extensions: [{ id: 'ext0', extension }],
      upload: { dir },
      clock,
      log,
    });
    const r = drive(host, clock, log);
    const client = await r.open();
    await drained(r);
    const seen = links.d1.requests.length;
    const subscribed = internal(messaging);

    const asked: readonly (readonly [string, Method, string, Value?])[] = [
      ['subscribe', 'SUBSCRIBE', level],
      ['links', 'GET', '$links'],
      ['own', 'GET', '$ext.ext0.x'],
      ['upload', 'CALL', '$upload', { maxBytes: 1 }],
    ];
    for (const [id, method, address, payload] of asked) {
      client.send({ id, address, method, ...(payload === undefined ? {} : { payload }) });
    }
    await r.settle();

    for (const [id] of asked) expect(responses(client, id), id).toMatchObject([notReady(id)]);
    expect(onApiRequest).not.toHaveBeenCalled();
    expect(links.d1.requests).toHaveLength(seen);
    expect(internal(messaging)).toEqual(subscribed);
  });

  it('[33 §13] a request in flight is answered, through afterRequest, before drain resolves', async () => {
    const order: string[] = [];
    const r = relayRig({ d1: house() }, [
      {
        afterRequest: () => {
          order.push('afterRequest');
        },
      },
    ]);
    const client = await r.open();
    const release = r.links.d1.hold('r1.level');
    get(client, '1');
    await r.settle();

    let answered = 0;
    const promise = r.host.drain().then(() => {
      answered = responses(client, '1').length;
      order.push('drained');
    });
    promise.catch(() => undefined);
    await r.settle();
    expect(order).toEqual([]);

    release();
    await r.settle();
    await promise;

    expect(order).toEqual(['afterRequest', 'drained']);
    expect(answered).toBe(1);
    expect(responses(client, '1')).toMatchObject([{ ok: true, body: 7 }]);
  });

  it('[33 §13] a request never answered → drain resolves at 2 s, not before', async () => {
    const r = relayRig({ d1: house() });
    const client = await r.open();
    r.links.d1.hold('r1.level');
    get(client, '1');
    await r.settle();

    const drain = draining(r.host);
    await r.advance(1999);
    expect(drain.done).toBe(false);

    await r.advance(1);
    expect(drain.done).toBe(true);
    await drain.promise;
  });

  it('[33 §2.1] several in flight, also of two sessions: 2 s for all together', async () => {
    const r = relayRig({ d1: house() });
    const one = await r.open();
    const two = await r.open();
    const release = r.links.d1.hold('r1.level');
    r.links.d1.hold('r1');
    get(one, '1');
    get(one, '2', 'd1:r1');
    get(two, '3', 'd1:r1');
    await r.settle();

    const drain = draining(r.host);
    await r.advance(1500);
    release();
    await r.settle();
    expect(responses(one, '1')).toMatchObject([{ ok: true }]);
    expect(drain.done).toBe(false);

    await r.advance(499);
    expect(drain.done).toBe(false);
    await r.advance(1);
    expect(drain.done).toBe(true);
    await drain.promise;
  });

  it('[29 §3] nothing in flight → drain resolves at once', async () => {
    const r = relayRig({ d1: house() });
    const client = await r.open();
    await r.ask(client, { address: level });

    const drain = draining(r.host);
    await r.settle();

    expect(drain.done).toBe(true);
    await drain.promise;
  });

  it('[33 §2.1] example: 7 is answered at 1.2 s, 8 gets not-ready, stop closes with 1001', async () => {
    const r = relayRig({ d1: house() });
    const client = await r.open();
    const release = r.links.d1.hold('r1.level');
    get(client, '7');
    await r.settle();

    const drain = draining(r.host);
    await r.advance(500);
    get(client, '8');
    await r.settle();
    expect(responses(client, '8')).toMatchObject([notReady('8')]);
    expect(drain.done).toBe(false);

    await r.advance(700);
    release();
    await r.settle();
    expect(responses(client, '7')).toMatchObject([{ ok: true, body: 7 }]);
    expect(drain.done).toBe(true);
    await drain.promise;
    expect(client.closed).toBeNull();

    await r.host.stop();
    expect(client.closed?.code).toBe(1001);
  });

  it('[33 §2.1] example: 7 is not answered, drain resolves at 2 s, stop closes with 1001', async () => {
    const r = relayRig({ d1: house() });
    const client = await r.open();
    r.links.d1.hold('r1.level');
    get(client, '7');
    await r.settle();

    const drain = draining(r.host);
    await r.advance(2000);
    expect(drain.done).toBe(true);
    await drain.promise;
    expect(client.closed).toBeNull();

    await r.host.stop();
    expect(client.closed?.code).toBe(1001);
  });

  it('[33 §2.1] stop drops a request still in flight: closed 1001, no response', async () => {
    const r = relayRig({ d1: house() });
    const client = await r.open();
    const release = r.links.d1.hold('r1.level');
    get(client, '1');
    await r.settle();
    const drain = draining(r.host);
    await r.advance(2000);
    await drain.promise;

    await r.host.stop();
    release();
    await r.settle();

    expect(client.closed?.code).toBe(1001);
    expect(responses(client, '1')).toEqual([]);
  });
});

/** Keeps who was called: `onConnection`, `onClose`. */
function watched(name: string, calls: string[], hold?: Promise<void>): WsExtension {
  return {
    onConnection: async () => {
      calls.push(`${name} onConnection`);
      await hold;
    },
    onClose: () => {
      calls.push(`${name} onClose`);
    },
  };
}

describe('drain: connections', () => {
  it('[33 §13] a connection awaiting its hello → 1001', async () => {
    const r = rig();
    const client = r.connect();

    await drained(r);

    expect(client.closed?.code).toBe(1001);
  });

  it('[33 §2.1] a connection inside onConnection → 1001; onClose once it settles', async () => {
    const calls: string[] = [];
    const slow = deferred();
    const r = rig([watched('a', calls), watched('b', calls, slow.promise), watched('c', calls)]);
    const client = await r.open();

    const drain = draining(r.host);
    await r.settle();
    expect(client.closed?.code).toBe(1001);
    expect(client.received).toEqual([]);
    expect(calls).toEqual(['a onConnection', 'b onConnection', 'a onClose']);

    slow.resolve();
    await r.settle();
    await drain.promise;
    expect(calls).toEqual(['a onConnection', 'b onConnection', 'a onClose', 'b onClose']);
  });

  it('[29 §3] a new connection during drain → closed 1001, no extension runs', async () => {
    const calls: string[] = [];
    const r = relayRig({ d1: house() }, [watched('a', calls)]);
    const open = await r.open();
    r.links.d1.hold('r1.level');
    get(open, '1');
    await r.settle();
    calls.length = 0;
    const drain = draining(r.host);
    await r.settle();

    const during = await r.open();
    await r.advance(2000);
    await drain.promise;
    const after = await r.open();

    for (const client of [during, after]) {
      expect(client.closed?.code).toBe(1001);
      expect(client.received).toEqual([]);
    }
    expect(calls).toEqual([]);
  });

  it('[33 §2.1] an open session stays open through drain and after it, until stop', async () => {
    const r = relayRig({ d1: house() });
    const client = await r.open();
    r.links.d1.hold('r1.level');
    get(client, '1');
    await r.settle();

    const drain = draining(r.host);
    await r.settle();
    expect(client.closed).toBeNull();
    await r.advance(2000);
    await drain.promise;
    await r.advance(60_000);
    expect(client.closed).toBeNull();

    await r.host.stop();
    expect(client.closed?.code).toBe(1001);
  });

  it("[33 §2.1] an open session's events still arrive: driver events and publish", async () => {
    const own = '$ext.a.x';
    const home = house();
    const r = extensionRig({ d1: home }, [
      {
        id: 'a',
        create: () => ({ apiAddresses: [{ pattern: own, methods: ['SUBSCRIBE'] }] }),
      },
    ]);
    const client = await r.open();
    await subscribe(r, client, level, own);
    await drained(r);
    const from = mark(client);

    home.devices.r1.set('level', 8);
    r.context('a').publish(own, 'news');
    await r.settle();

    expect(eventsAt(client, level, from)).toMatchObject([{ value: 8 }]);
    expect(eventsAt(client, own, from)).toMatchObject([{ value: 'news' }]);
  });

  it("[33 §2.1] an open session's control messages still reach onMessage", async () => {
    const got: Control[] = [];
    const r = rig([
      {
        messageTypes: ['renew'],
        onMessage: (_, msg) => {
          got.push(msg);
        },
      },
    ]);
    const client = await r.open();
    await drained(r);

    client.send({ type: 'renew', token: 't' });
    await r.settle();

    expect(got).toEqual([{ type: 'renew', token: 't' }]);
    expect(client.closed).toBeNull();
  });
});

describe('drain: extensions', () => {
  it('[33 §13] an extension keeps its subscriptions until stop; drain does not call its stop()', async () => {
    const stop = vi.fn(() => Promise.resolve());
    const home = house();
    const r = extensionRig({ d1: home }, [{ id: 'a', create: () => ({ stop }) }]);
    const got: Value[] = [];
    r.context('a').subscribe(at('d1', 'r1.level'), (event) => {
      if ('value' in event) got.push(event.value ?? null);
    });
    await r.settle();
    await drained(r);

    home.devices.r1.set('level', 8);
    await r.settle();

    expect(got).toEqual([7, 8]);
    expect(stop).not.toHaveBeenCalled();

    await r.host.stop();
    expect(stop).toHaveBeenCalledTimes(1);
    expect(internal(r.messaging)).toEqual([]);
  });

  it("[33 §13] stop closes the sessions with 1001, then calls the extensions' stop()", async () => {
    const order: string[] = [];
    const r = rig([
      {
        onClose: () => {
          order.push('session closed');
        },
        stop: () => {
          order.push(`stop, the client has ${String(client?.closed?.code)}`);
          return Promise.resolve();
        },
      },
    ]);
    const client: FakeWireClient | undefined = await r.open();
    await drained(r);
    expect(order).toEqual([]);

    await r.host.stop();

    expect(order).toEqual(['session closed', 'stop, the client has 1001']);
  });
});
