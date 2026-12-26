import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  type Caller,
  failWritesOf,
  lock,
  rows,
  secretsPath,
  type Store,
  TestEnv,
} from './testing/store-fixtures.js';

const internalError = { ok: false, error: { kind: 'internal-error' } };

let env: TestEnv;
let store: Store;
let caller: Caller;
beforeEach(async () => {
  env = new TestEnv();
  store = await env.start();
  caller = store.caller();
});
afterEach(() => env.close());

/** What the mirror shows, then what a new store reads from disk. */
async function expectStored(expected: Readonly<Record<string, number>>): Promise<void> {
  const holds = async (at: Caller): Promise<void> => {
    expect([...(await at.client.list())].sort()).toEqual(Object.keys(expected).sort());
    for (const [key, value] of Object.entries(expected)) {
      await expect(at.client.get(key)).resolves.toBe(value);
    }
  };
  await holds(caller);
  await env.stop(store);
  await holds((await env.start()).caller());
}

describe('a failed write', () => {
  it('[10 §12] a failed set leaves the mirror as it was, answers internal-error', async () => {
    await caller.client.set('a', 1);
    const unlock = lock(env.path);
    try {
      await expect(caller.ask('set', { key: 'a', value: 2 })).resolves.toMatchObject(internalError);
      await expect(caller.ask('set', { key: 'b', value: 2 })).resolves.toMatchObject(internalError);
      // The read is answered while the file is locked: it comes from memory (10 §8).
      await expect(caller.client.get('a')).resolves.toBe(1);
    } finally {
      unlock();
    }

    await expectStored({ a: 1 });
  });

  it('[10 §12] a failed delete leaves the mirror as it was, answers internal-error', async () => {
    await caller.client.set('a', 1);
    const unlock = lock(env.path);
    try {
      await expect(caller.ask('delete', { key: 'a' })).resolves.toMatchObject(internalError);
    } finally {
      unlock();
    }

    await expectStored({ a: 1 });
  });

  it('[10 §12] a batch failing on its last op applies nothing, on disk or in the mirror', async () => {
    await caller.client.set('changed', 1);
    await caller.client.set('removed', 1);
    failWritesOf(env.path, 'boom');

    await expect(
      caller.ask('batch', {
        ops: [
          { op: 'set', key: 'new', value: 2 },
          { op: 'set', key: 'changed', value: 2 },
          { op: 'delete', key: 'removed' },
          { op: 'set', key: 'boom', value: 2 },
        ],
      }),
    ).resolves.toMatchObject(internalError);

    expect(rows(env.path).map(({ key, value }) => [key, value])).toEqual([
      ['changed', 1],
      ['removed', 1],
    ]);
    await expectStored({ changed: 1, removed: 1 });
  });

  it.each([
    ['secrets', true],
    ['main', false],
  ])(
    '[10 §9] a batch of sensitive and plain ops is all or nothing when the %s file fails last',
    async (_, lastIsSensitive) => {
      await caller.client.set('plain', 1);
      await caller.client.set('secret', 1, { sensitive: true });
      failWritesOf(lastIsSensitive ? secretsPath(env.path) : env.path, 'boom');
      const plain = [
        { op: 'set', key: 'plain', value: 2 },
        { op: 'set', key: 'new-plain', value: 2 },
      ];
      const secret = [
        { op: 'set', key: 'secret', value: 2, sensitive: true },
        { op: 'set', key: 'new-secret', value: 2, sensitive: true },
      ];
      const boom = { op: 'set', key: 'boom', value: 2, sensitive: lastIsSensitive };
      const ops = lastIsSensitive ? [...plain, ...secret, boom] : [...secret, ...plain, boom];

      await expect(caller.ask('batch', { ops })).resolves.toMatchObject(internalError);

      expect(rows(env.path).map(({ key, value }) => [key, value])).toEqual([['plain', 1]]);
      expect(rows(secretsPath(env.path)).map(({ key, value }) => [key, value])).toEqual([
        ['secret', 1],
      ]);
      await expectStored({ plain: 1, secret: 1 });
    },
  );
});
