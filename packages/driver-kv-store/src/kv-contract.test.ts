import type { Value } from '@kapsle/module-sdk';
import { kvContract } from '@kapsle/module-sdk/testing/contract';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { type Caller, TestEnv } from './testing/store-fixtures.js';

describe('[10 §12.1] the driver on a temp sqlite file', () => {
  const envs: TestEnv[] = [];
  afterEach(async () => {
    for (const env of envs.splice(0)) await env.close();
  });

  kvContract(async () => {
    const env = new TestEnv();
    envs.push(env);
    return { messaging: (await env.start()).caller().messaging };
  });
});

describe('the six methods', () => {
  let env: TestEnv;
  let caller: Caller;
  beforeEach(async () => {
    env = new TestEnv();
    caller = (await env.start()).caller();
  });
  afterEach(() => env.close());

  it('[10 §12] get of a missing key is domain-error/key-not-found, not internal-error', async () => {
    await expect(caller.ask('get', { key: 'nothing' })).resolves.toMatchObject({
      ok: false,
      error: { kind: 'domain-error', domainErrorKind: 'key-not-found' },
    });
  });

  it('[10 §12] has never errors, for a present and a missing key', async () => {
    await caller.client.set('a', 1);

    await expect(caller.ask('has', { key: 'a' })).resolves.toMatchObject({ ok: true, body: true });
    await expect(caller.ask('has', { key: 'b' })).resolves.toMatchObject({ ok: true, body: false });
  });

  it('[10 §12] delete of a never-set key resolves true; an existing key is removed', async () => {
    await caller.client.set('a', 1);

    await expect(caller.ask('delete', { key: 'nothing' })).resolves.toMatchObject({
      ok: true,
      body: true,
    });
    await expect(caller.ask('delete', { key: 'a' })).resolves.toMatchObject({
      ok: true,
      body: true,
    });
    await expect(caller.client.has('a')).resolves.toBe(false);
  });

  it('[10 §12] set echoes exactly its value, an array too; get reads it back', async () => {
    const values: readonly Value[] = ['text', '', 0, false, null, ['DI.01', 'DI.02'], { a: [1] }];

    for (const [index, value] of values.entries()) {
      const key = `group.${String(index)}`;
      await expect(caller.ask('set', { key, value })).resolves.toHaveProperty('body', value);
      await expect(caller.ask('get', { key })).resolves.toHaveProperty('body', value);
    }
  });

  it('[10 §12] list gives the stored keys', async () => {
    await expect(caller.client.list()).resolves.toEqual([]);

    await caller.client.set('a.1', 1);
    await caller.client.set('b:2', 2);
    await caller.client.set('a.1', 3);

    expect([...(await caller.client.list())].sort()).toEqual(['a.1', 'b:2']);
  });

  it('[10 §12] batch applies ops in order: set then delete leaves the key absent', async () => {
    await expect(
      caller.ask('batch', {
        ops: [
          { op: 'set', key: 'gone', value: 1 },
          { op: 'delete', key: 'gone' },
          { op: 'set', key: 'kept', value: 2 },
          { op: 'set', key: 'kept', value: 3 },
        ],
      }),
    ).resolves.toMatchObject({ ok: true, body: true });

    await expect(caller.client.list()).resolves.toEqual(['kept']);
    await expect(caller.client.get('kept')).resolves.toBe(3);
  });
});
