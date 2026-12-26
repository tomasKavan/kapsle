import type { Value } from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import { address, tail } from '../address.js';
import { driverId } from '../driver-id.js';
import type { Response, ResponseError } from '../envelope.js';
import { kvContract } from './contract/kv-contract.js';
import { FakeClock } from './fake-clock.js';
import { FakeKv, type KvMethod } from './fake-kv.js';
import { FakeMessaging } from './fake-messaging.js';

const kv = driverId('kv');

/** A fake store linked as `kv`, and a way to ask it. */
function setup(initial?: Readonly<Record<string, Value>>) {
  const messaging = new FakeMessaging(new FakeClock());
  const store = new FakeKv(initial);
  messaging.peer(kv, store);
  const ask = async (method: KvMethod, args?: Value): Promise<Response> =>
    messaging.call(address(kv, tail(method)), args);
  return { messaging, store, ask };
}

const broken: ResponseError = { kind: 'internal-error', detail: 'disk full' };
const failed = { ok: false, error: broken };

kvContract(() => ({ messaging: setup().messaging }));

describe('[10 §12.1] FakeKv', () => {
  it('[10 §12.1] without initial nothing is stored', () => {
    expect([...new FakeKv().data]).toEqual([]);
  });

  it('[10 §12.1] initial is stored', async () => {
    const { store, ask } = setup({ 'adopted.28-0001': { enabled: ['temperature'] } });

    expect([...store.data]).toEqual([['adopted.28-0001', { enabled: ['temperature'] }]]);
    await expect(ask('get', { key: 'adopted.28-0001' })).resolves.toMatchObject({
      ok: true,
      body: { enabled: ['temperature'] },
    });
  });

  it('[10 §12.1] data shows what is stored', async () => {
    const { store, ask } = setup({ a: 1 });

    await ask('set', { key: 'b', value: 2 });
    await ask('delete', { key: 'a' });
    expect([...store.data]).toEqual([['b', 2]]);

    await ask('batch', {
      ops: [
        { op: 'set', key: 'c', value: 3 },
        { op: 'delete', key: 'b' },
      ],
    });
    expect([...store.data]).toEqual([['c', 3]]);
  });

  it('[10 §12.1] calls records the method and args of each call, in order', async () => {
    const { store, ask } = setup();
    const ops = [{ op: 'delete', key: 'a' }];

    await ask('get', { key: 'a' });
    await ask('has', { key: 'a' });
    await ask('set', { key: 'a', value: 1, sensitive: true });
    await ask('delete', { key: 'a' });
    await ask('list');
    await ask('batch', { ops });

    expect(store.calls).toEqual([
      { method: 'get', args: { key: 'a' } },
      { method: 'has', args: { key: 'a' } },
      { method: 'set', args: { key: 'a', value: 1, sensitive: true } },
      { method: 'delete', args: { key: 'a' } },
      { method: 'list', args: undefined },
      { method: 'batch', args: { ops } },
    ]);
  });

  it('[10 §12.1] fail answers the next call of that method with the error, once', async () => {
    const { store, ask } = setup({ a: 1 });
    store.fail('set', broken);

    await expect(ask('set', { key: 'a', value: 2 })).resolves.toMatchObject(failed);
    expect(store.data.get('a')).toBe(1);

    await expect(ask('set', { key: 'a', value: 3 })).resolves.toMatchObject({ ok: true, body: 3 });
    expect(store.data.get('a')).toBe(3);
    expect(store.calls.map((call) => call.method)).toEqual(['set', 'set']);
  });

  it('[10 §12.1] fail with times answers that many calls with the error', async () => {
    const { store, ask } = setup({ a: 1 });
    store.fail('get', broken, 2);

    await expect(ask('get', { key: 'a' })).resolves.toMatchObject(failed);
    await expect(ask('get', { key: 'a' })).resolves.toMatchObject(failed);
    await expect(ask('get', { key: 'a' })).resolves.toMatchObject({ ok: true, body: 1 });
  });

  it('[10 §12.1] fail leaves the other methods normal', async () => {
    const { store, ask } = setup({ a: 1 });
    store.fail('get', broken);

    await expect(ask('has', { key: 'a' })).resolves.toMatchObject({ ok: true, body: true });
    await expect(ask('list')).resolves.toMatchObject({ ok: true, body: ['a'] });
    await expect(ask('get', { key: 'a' })).resolves.toMatchObject(failed);
  });

  it.each([
    ['get', { key: 7 }],
    ['has', { key: 7 }],
    ['set', { key: 7, value: 1 }],
    ['delete', { key: 7 }],
    ['batch', { ops: [{ op: 'set', key: 7, value: 1 }] }],
    ['batch', { ops: [{ op: 'delete', key: 7 }] }],
  ] satisfies [KvMethod, Value][])(
    '[10 §12.1] a non-string key of %s is bad-payload: %o',
    async (method, args) => {
      const { store, ask } = setup({ a: 1 });

      await expect(ask(method, args)).resolves.toMatchObject({
        ok: false,
        error: { kind: 'bad-payload' },
      });

      expect([...store.data]).toEqual([['a', 1]]);
    },
  );
});
