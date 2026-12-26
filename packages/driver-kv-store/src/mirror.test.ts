import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { secretsPath, seed, TestEnv } from './testing/store-fixtures.js';

let env: TestEnv;
beforeEach(() => {
  env = new TestEnv();
});
afterEach(() => env.close());

describe('the mirror', () => {
  it('[10 §12] mirror after configure() holds what the file held, across a restart', async () => {
    const first = await env.start();
    const before = first.caller().client;
    await before.set('a', ['DI.01', 'DI.02']);
    await before.set('gone', 1);
    await before.delete('gone');
    await before.batch([{ op: 'set', key: 'b', value: { on: true } }]);
    await env.stop(first);

    const after = (await env.start()).caller().client;

    expect([...(await after.list())].sort()).toEqual(['a', 'b']);
    await expect(after.get('a')).resolves.toEqual(['DI.01', 'DI.02']);
    await expect(after.get('b')).resolves.toEqual({ on: true });
    await expect(after.has('gone')).resolves.toBe(false);
  });

  it('[10 §12] mirror after configure() holds the rows of a file written before', async () => {
    seed(env.path, [{ namespace: 'driver.x', key: 'old', value: { n: 1 } }]);
    seed(secretsPath(env.path), [{ namespace: 'driver.x', key: 'secret', value: 'pem' }]);

    const client = (await env.start()).caller().client;

    expect([...(await client.list())].sort()).toEqual(['old', 'secret']);
    await expect(client.get('old')).resolves.toEqual({ n: 1 });
    await expect(client.get('secret')).resolves.toBe('pem');
  });
});
