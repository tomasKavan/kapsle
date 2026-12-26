import { join } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  describeStore,
  openFiles,
  rows,
  secretsPath,
  seed,
  TestEnv,
} from './testing/store-fixtures.js';

let env: TestEnv;
let next: { path: string };
beforeEach(() => {
  env = new TestEnv();
  next = { path: join(env.dir, 'next.db') };
});
afterEach(() => env.close());

/** Lets everything that can run without the reload run. */
async function flush(): Promise<void> {
  for (let i = 0; i < 5; i += 1) await new Promise((resolve) => setImmediate(resolve));
}

describe('a reload', () => {
  it('[10 §12] a path change closes the old handle and rehydrates from the new file', async () => {
    seed(next.path, [{ namespace: 'driver.x', key: 'there', value: 2 }]);
    const store = await env.start();
    const { client } = store.caller();
    await client.set('here', 1);
    await client.set('secret', 's', { sensitive: true });
    expect(openFiles()).toContain(env.path);

    await store.prepareReload(next);
    expect(openFiles()).not.toContain(env.path);
    expect(openFiles()).not.toContain(secretsPath(env.path));
    await store.reload(next);

    await expect(client.list()).resolves.toEqual(['there']);
    await expect(client.get('there')).resolves.toBe(2);
    await client.set('after', 3);
    expect(rows(next.path).map(({ key }) => key)).toEqual(['after', 'there']);
    expect(rows(env.path).map(({ key }) => key)).toEqual(['here']);
  });

  it('[10 §12] a request arriving mid-swap resolves only after the swap', async () => {
    seed(env.path, [{ namespace: 'driver.x', key: 'k', value: 'old' }]);
    seed(next.path, [{ namespace: 'driver.x', key: 'k', value: 'new' }]);
    const store = await env.start();
    const caller = store.caller();
    await store.prepareReload(next);

    let settled = 0;
    const count = <T>(value: T): T => {
      settled += 1;
      return value;
    };
    const got = caller.ask('get', { key: 'k' }).then(count);
    const set = caller.ask('set', { key: 'written', value: 1 }).then(count);
    await flush();
    expect(settled).toBe(0);

    await store.reload(next);

    await expect(got).resolves.toMatchObject({ ok: true, body: 'new' });
    await expect(set).resolves.toMatchObject({ ok: true, body: 1 });
    expect(rows(next.path).map(({ key }) => key)).toEqual(['k', 'written']);
  });

  it('[10 §12] isConfigEqual is true for the same path, so main calls no reload', async () => {
    const descriptor = await describeStore();

    expect(descriptor.isConfigEqual({ path: '/data/a.db' }, { path: '/data/a.db' })).toBe(true);
    expect(descriptor.isConfigEqual({ path: '/data/a.db' }, { path: '/data/b.db' })).toBe(false);
  });
});
