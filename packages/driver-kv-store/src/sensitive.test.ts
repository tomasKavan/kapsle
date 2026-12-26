import { statSync } from 'node:fs';
import { inspect } from 'node:util';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  type Caller,
  lock,
  rows,
  secretsPath,
  type Store,
  TestEnv,
} from './testing/store-fixtures.js';

let env: TestEnv;
let store: Store;
let caller: Caller;
beforeEach(async () => {
  env = new TestEnv();
  store = await env.start();
  caller = store.caller();
});
afterEach(() => env.close());

const keysOf = (path: string): readonly string[] => rows(path).map(({ key }) => key);

describe('sensitive values', () => {
  it('[10 §7] a sensitive key goes to the .secrets.db file, not to path', async () => {
    await caller.client.set('plain', 1);
    await caller.client.set('tls.key', 'pem', { sensitive: true });

    expect(secretsPath(env.path)).toBe(`${env.dir}/kv.secrets.db`);
    expect(keysOf(secretsPath(env.path))).toEqual(['tls.key']);
    expect(keysOf(env.path)).toEqual(['plain']);
  });

  it('[10 §7] get, has, list and delete work across both files, also after a restart', async () => {
    await caller.client.set('plain', 1);
    await caller.client.set('secret', 2, { sensitive: true });
    await env.stop(store);
    const { client } = (await env.start()).caller();

    await expect(client.get('plain')).resolves.toBe(1);
    await expect(client.get('secret')).resolves.toBe(2);
    await expect(client.has('secret')).resolves.toBe(true);
    expect([...(await client.list())].sort()).toEqual(['plain', 'secret']);

    await client.delete('secret');
    await client.delete('plain');
    await expect(client.list()).resolves.toEqual([]);
    expect(rows(env.path)).toEqual([]);
    expect(rows(secretsPath(env.path))).toEqual([]);
  });

  it('[10 §7] re-setting with the other flag moves the key, in both directions', async () => {
    await caller.client.set('k', 1);

    await caller.client.set('k', 2, { sensitive: true });
    expect(keysOf(env.path)).toEqual([]);
    expect(keysOf(secretsPath(env.path))).toEqual(['k']);
    await expect(caller.client.get('k')).resolves.toBe(2);

    await caller.client.set('k', 3);
    expect(keysOf(env.path)).toEqual(['k']);
    expect(keysOf(secretsPath(env.path))).toEqual([]);
    await expect(caller.client.get('k')).resolves.toBe(3);
    await expect(caller.client.list()).resolves.toEqual(['k']);
  });

  it('[10 §7] a sensitive batch op goes to the secrets file', async () => {
    await caller.client.set('moved', 1);

    await caller.client.batch([
      { op: 'set', key: 'plain', value: 1 },
      { op: 'set', key: 'secret', value: 2, sensitive: true },
      { op: 'set', key: 'moved', value: 3, sensitive: true },
    ]);

    expect(keysOf(env.path)).toEqual(['plain']);
    expect(keysOf(secretsPath(env.path))).toEqual(['moved', 'secret']);
  });

  it('[10 §7] both database files have mode 0600', async () => {
    await caller.client.set('plain', 1);
    await caller.client.set('secret', 2, { sensitive: true });

    expect(statSync(env.path).mode & 0o777).toBe(0o600);
    expect(statSync(secretsPath(env.path)).mode & 0o777).toBe(0o600);
  });

  it('[10 §7] a sensitive value is never logged, also when the write fails', async () => {
    const value = 'PRIVATE-KEY-9f3a';
    const logged = (): string =>
      inspect(store.ctx.log.entries, { depth: Infinity, maxStringLength: Infinity });

    await caller.client.set('k', value, { sensitive: true });
    await caller.client.get('k');
    await caller.client.batch([{ op: 'set', key: 'k2', value, sensitive: true }]);
    const unlock = lock(secretsPath(env.path));
    try {
      await expect(
        caller.ask('set', { key: 'k', value: `${value}-2`, sensitive: true }),
      ).resolves.toMatchObject({ ok: false, error: { kind: 'internal-error' } });
      const failed = await caller.ask('batch', {
        ops: [{ op: 'set', key: 'k3', value, sensitive: true }],
      });
      expect(failed.ok).toBe(false);
      expect(inspect(failed, { depth: Infinity })).not.toContain(value);
    } finally {
      unlock();
    }

    expect(logged()).not.toContain(value);
  });
});
