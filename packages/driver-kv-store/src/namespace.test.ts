import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { rows, type Store, TestEnv } from './testing/store-fixtures.js';

let env: TestEnv;
let store: Store;
beforeEach(async () => {
  env = new TestEnv();
  store = await env.start();
});
afterEach(() => env.close());

describe('namespaces', () => {
  it('[10 §12] driver x and api x land in driver.x and api.x, no collision', async () => {
    const driver = store.caller('driver', 'x').client;
    const api = store.caller('api', 'x').client;

    await driver.set('k', 'of the driver');
    await api.set('k', 'of the api');
    await api.set('only-api', 1);

    await expect(driver.get('k')).resolves.toBe('of the driver');
    await expect(api.get('k')).resolves.toBe('of the api');
    await expect(driver.list()).resolves.toEqual(['k']);
    expect(rows(env.path)).toEqual([
      { namespace: 'api.x', key: 'k', value: 'of the api' },
      { namespace: 'api.x', key: 'only-api', value: 1 },
      { namespace: 'driver.x', key: 'k', value: 'of the driver' },
    ]);

    await api.delete('k');
    await expect(driver.get('k')).resolves.toBe('of the driver');
  });

  it('[10 §12] no payload field reaches the keys of another namespace', async () => {
    const owner = store.caller('driver', 'x').client;
    await owner.set('k', 'mine');
    const other = store.caller('api', 'y');
    // Refused or ignored: the design gives these fields no meaning.
    const claim = {
      namespace: 'driver.x',
      instanceId: 'x',
      instanceType: 'driver',
      origin: { instanceId: 'x', instanceType: 'driver' },
    };

    const got = await other.ask('get', { ...claim, key: 'k' });
    const listed = await other.ask('list', claim);
    await other.ask('set', { ...claim, key: 'k', value: 'theirs' });
    await other.ask('delete', { ...claim, key: 'k' });
    await other.ask('batch', { ...claim, ops: [{ ...claim, op: 'delete', key: 'k' }] });

    expect(got.ok).toBe(false);
    if (listed.ok) expect(listed.body).toEqual([]);
    await expect(owner.get('k')).resolves.toBe('mine');
  });
});
