import { describe, expect, it } from 'vitest';

import { ClientError } from '../client-error.js';
import type { ClientState } from '../client-state.js';
import type { Control } from '../control.js';
import type { KapsleClient } from '../kapsle-client.js';
import type { Value } from '../value.js';
import type { WireEvent } from '../wire-event.js';
import { kapsleClientContract, type KapsleClientHarness } from './contract/index.js';
import { FakeKapsleClient } from './fake-kapsle-client.js';

const RO = 'ONB:2.unipi.ro.04';
const DI = 'ONB:2.unipi.di.01';
const FORBIDDEN = { kind: 'acl', code: 'forbidden' };
const CONNECTION_LOST = { error: { kind: 'ws', code: 'connection-lost' } };
const SET_LANG: Control = { type: 'setLang', lang: ['cs', 'en'] };

/** Lets every pending promise run. */
async function flush(): Promise<void> {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
}

function subscriber(client: KapsleClient, address: string) {
  const events: WireEvent[] = [];
  const off = client.subscribe(address, (event) => {
    events.push(event);
  });
  return { events, off };
}

describe('[33 §13.1] FakeKapsleClient', () => {
  it('[33 §13.1] starts open and takes the given parts of the hello', () => {
    const client = new FakeKapsleClient({ hello: { apiId: 'home', session: 's-9' } });

    expect(client.state).toBe('open');
    expect(client.hello).toMatchObject({ type: 'hello', v: 1, apiId: 'home', session: 's-9' });
  });

  it('[33 §13.1] answers with a value', async () => {
    const client = new FakeKapsleClient();
    client.answer('$ext.lang.strings', 'get', { de: { ok: 'OK' } });

    await expect(client.get('$ext.lang.strings')).resolves.toEqual({ de: { ok: 'OK' } });
  });

  it('[33 §13.1] answers with a ClientError', async () => {
    const client = new FakeKapsleClient();
    const error = new ClientError(FORBIDDEN);
    client.answer(RO, 'call', error);

    await expect(client.call(RO)).rejects.toBe(error);
  });

  it('[33 §13.1] answers with a function of the argument', async () => {
    const client = new FakeKapsleClient();
    client.answer(RO, 'set', (arg) => [arg]);
    client.answer(RO, 'call', (arg) => (arg === 'no' ? new ClientError(FORBIDDEN) : arg));

    await expect(client.set(RO, true)).resolves.toEqual([true]);
    await expect(client.call(RO, 'yes')).resolves.toBe('yes');
    await expect(client.call(RO, 'no')).rejects.toMatchObject({ error: FORBIDDEN });
  });

  it.each(['get', 'set', 'call'] as const)(
    '[33 §13.1] an unanswered %s throws, naming the address and the op',
    async (op) => {
      const client = new FakeKapsleClient();
      const request = async (): Promise<Value> => client[op](RO, true);

      await expect(request).rejects.toThrow(new RegExp(`${op} ${RO}`));
    },
  );

  it('[33 §13.1] a subscription starts with the last get answer or push', async () => {
    const client = new FakeKapsleClient();
    client.answer(RO, 'get', false);
    client.answer(DI, 'get', false);
    client.push(DI, true);

    const ro = subscriber(client, RO);
    const di = subscriber(client, DI);
    await flush();
    expect(ro.events).toStrictEqual([{ address: RO, value: false }]);
    expect(di.events).toStrictEqual([{ address: DI, value: true }]);

    client.answer(DI, 'get', false);
    const later = subscriber(client, DI);
    await flush();
    expect(later.events).toStrictEqual([{ address: DI, value: false }]);
  });

  it('[33 §13.1] a subscription to an address without a value gets no event', async () => {
    const client = new FakeKapsleClient();
    client.answer(RO, 'set', true);

    const ro = subscriber(client, RO);
    await flush();

    expect(ro.events).toEqual([]);
  });

  it('[33 §13.1] a get answered with ClientError reaches a new subscriber as error', async () => {
    const client = new FakeKapsleClient();
    client.answer(RO, 'get', new ClientError(FORBIDDEN));

    const ro = subscriber(client, RO);
    await flush();

    expect(ro.events).toStrictEqual([{ address: RO, error: FORBIDDEN }]);
  });

  it.each(['ONB:2.unipi.di', 'ONB:2.unipi.*'])(
    '[33 §13.1] a subscription to %s starts with each covered address',
    async (address) => {
      const client = new FakeKapsleClient();
      client.answer(DI, 'get', false);
      client.push('ONB:2.unipi.di.02', true);
      client.push('EXT:2.unipi.di.01', true);

      const sub = subscriber(client, address);
      await flush();

      expect(sub.events).toStrictEqual([
        { address: DI, value: false },
        { address: 'ONB:2.unipi.di.02', value: true },
      ]);
    },
  );

  it('[33 §13.1] push reaches every covering subscriber, with seq', async () => {
    const client = new FakeKapsleClient();
    const covering = [DI, DI, 'ONB:2.unipi.di', 'ONB:2.unipi.*'].map((a) => subscriber(client, a));
    const other = subscriber(client, RO);
    await flush();

    client.push(DI, true, 812);
    await flush();

    for (const { events } of covering) {
      expect(events).toStrictEqual([{ address: DI, seq: 812, value: true }]);
    }
    expect(other.events).toEqual([]);
  });

  it('[33 §13.1] push does not reach a subscriber that has left', async () => {
    const client = new FakeKapsleClient();
    const di = subscriber(client, DI);
    await flush();
    di.off();

    client.push(DI, true);
    await flush();

    expect(di.events).toEqual([]);
  });

  it('[33 §13.1] drop() is reconnecting and rejects what is in flight', async () => {
    const client = new FakeKapsleClient();
    client.answer(RO, 'set', true);
    const states: ClientState[] = [];
    client.onState((s) => states.push(s));

    const lost = expect(client.set(RO, true)).rejects.toMatchObject(CONNECTION_LOST);
    client.drop();

    await lost;
    expect(client.state).toBe('reconnecting');
    expect(states).toEqual(['reconnecting']);
  });

  it.each([
    {
      state: 'reconnecting',
      leave: (c: FakeKapsleClient) => {
        c.drop();
      },
    },
    {
      state: 'closed',
      leave: (c: FakeKapsleClient) => {
        c.close();
      },
    },
  ])('[33 §13.1] requests reject while $state', async ({ state, leave }) => {
    const client = new FakeKapsleClient();
    client.answer(RO, 'get', false);
    client.answer(RO, 'set', true);
    client.answer(RO, 'call', null);

    leave(client);

    expect(client.state).toBe(state);
    await expect(client.get(RO)).rejects.toMatchObject(CONNECTION_LOST);
    await expect(client.set(RO, true)).rejects.toMatchObject(CONNECTION_LOST);
    await expect(client.call(RO)).rejects.toMatchObject(CONNECTION_LOST);
  });

  it('[33 §13.1] restore() opens and gives each live subscription the current value', async () => {
    const client = new FakeKapsleClient();
    client.answer(RO, 'get', false);
    client.answer(DI, 'get', false);
    const ro = subscriber(client, RO);
    const di = subscriber(client, DI);
    await flush();
    di.off();
    client.drop();
    client.push(RO, true);
    await flush();
    expect(ro.events).toStrictEqual([{ address: RO, value: false }]);

    client.restore();
    await flush();

    expect(client.state).toBe('open');
    expect(ro.events).toStrictEqual([
      { address: RO, value: false },
      { address: RO, value: true },
    ]);
    expect(di.events).toHaveLength(1);
  });

  it('[33 §13.1] counts each reconnect() in every state, and not as a request', () => {
    const client = new FakeKapsleClient();
    expect(client.reconnects).toBe(0);

    client.reconnect();
    expect(client.reconnects).toBe(1);
    client.drop();
    client.reconnect();
    client.reconnect();
    expect(client.reconnects).toBe(3);
    client.close();
    client.reconnect();

    expect(client.reconnects).toBe(4);
    expect(client.requests).toEqual([]);
  });

  it('[33 §13.1] reconnect() does not open it after drop(); restore() does', async () => {
    const client = new FakeKapsleClient();
    client.drop();
    const states: ClientState[] = [];
    client.onState((s) => states.push(s));

    client.reconnect();
    await flush();
    expect(client.state).toBe('reconnecting');
    expect(states).toEqual([]);

    client.restore();
    expect(client.state).toBe('open');
  });

  it('[33 §13.1] keeps in `sent` each message as it is, in order, and not as a request', () => {
    const client = new FakeKapsleClient();
    expect(client.sent).toEqual([]);

    client.send(SET_LANG);
    client.send({ type: 'auth', token: 't-1' });
    client.send(SET_LANG);

    expect(client.sent).toStrictEqual([SET_LANG, { type: 'auth', token: 't-1' }, SET_LANG]);
    expect(client.requests).toEqual([]);
  });

  it('[33 §13.1] `send` after drop() is not in `sent`, also not after restore()', async () => {
    const client = new FakeKapsleClient();
    client.send(SET_LANG);
    client.drop();

    client.send({ type: 'lost' });
    expect(client.sent).toStrictEqual([SET_LANG]);
    client.restore();
    await flush();

    expect(client.state).toBe('open');
    expect(client.sent).toStrictEqual([SET_LANG]);
  });

  it('[33 §13.1] `send` after close() is not in `sent`', () => {
    const client = new FakeKapsleClient();
    client.send(SET_LANG);
    client.close();

    client.send({ type: 'lost' });

    expect(client.sent).toStrictEqual([SET_LANG]);
  });

  it('[33 §13.1] `send` after restore() is in `sent` again', () => {
    const client = new FakeKapsleClient();
    client.drop();
    client.restore();

    client.send(SET_LANG);

    expect(client.sent).toStrictEqual([SET_LANG]);
  });

  it('[33 §13.1] logs all five ops and lists the live subscriptions', async () => {
    const client = new FakeKapsleClient();
    client.answer(RO, 'get', false);
    client.answer(RO, 'set', true);
    client.answer(RO, 'call', null);

    await client.get(RO);
    await client.set(RO, true, { timeoutMs: 100 });
    await client.call(RO, { a: 1 });
    const ro = subscriber(client, RO);
    subscriber(client, DI);
    expect(client.subscriptions).toEqual([RO, DI]);
    ro.off();

    expect(client.subscriptions).toEqual([DI]);
    expect(client.requests).toStrictEqual([
      { op: 'get', address: RO },
      { op: 'set', address: RO, payload: true, opts: { timeoutMs: 100 } },
      { op: 'call', address: RO, payload: { a: 1 } },
      { op: 'subscribe', address: RO },
      { op: 'subscribe', address: DI },
      { op: 'unsubscribe', address: RO },
    ]);
  });
});

/** The fake, with two settable fields of one device. */
function harness(): KapsleClientHarness {
  const client = new FakeKapsleClient();
  const addresses = ['home:device.local.12.a', 'home:device.local.12.b'] as const;
  const failing = 'home:device.local.13.a';
  for (const address of addresses) {
    client.answer(address, 'get', false);
    client.answer(address, 'set', (value) => {
      client.push(address, value);
      return value;
    });
  }
  for (const op of ['get', 'set', 'call'] as const) {
    client.answer(failing, op, new ClientError(FORBIDDEN));
  }
  return {
    client,
    addresses,
    device: 'home:device.local.12',
    pattern: 'home:device.local.*',
    failing,
    change: (address, value) => {
      client.push(address, value);
      return Promise.resolve();
    },
    drop: () => {
      client.drop();
      return Promise.resolve();
    },
    restore: () => {
      client.restore();
      return Promise.resolve();
    },
  };
}

kapsleClientContract(harness);
