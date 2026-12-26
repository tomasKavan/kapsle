import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import {
  type Caller,
  type Row,
  rows,
  secretsPath,
  seed,
  TestEnv,
} from './testing/store-fixtures.js';

const badPayload = { ok: false, error: { kind: 'bad-payload' } };
const ok = { ok: true };

/** 256 KiB as JSON text, the two quotes counted: within the limit however a value is measured. */
const largest = 'x'.repeat(256 * 1024 - 2);
/** Over 256 KiB however it is measured. */
const tooLarge = 'x'.repeat(256 * 1024 + 1);

function keys(count: number, namespace = 'driver.x'): readonly Row[] {
  return Array.from({ length: count }, (_, i) => ({ namespace, key: `k${String(i)}`, value: 1 }));
}

let env: TestEnv;
beforeEach(() => {
  env = new TestEnv();
});
afterEach(() => env.close());

async function start(): Promise<Caller> {
  return (await env.start()).caller();
}

describe('limits', () => {
  it('[10 §3] a value of 256 KiB is stored, a larger one is bad-payload', async () => {
    const caller = await start();

    await expect(caller.ask('set', { key: 'a', value: largest })).resolves.toMatchObject(ok);
    await expect(caller.ask('set', { key: 'a', value: tooLarge })).resolves.toMatchObject(
      badPayload,
    );
    await expect(caller.ask('set', { key: 'b', value: tooLarge })).resolves.toMatchObject(
      badPayload,
    );

    await expect(caller.client.get('a')).resolves.toBe(largest);
    await expect(caller.client.has('b')).resolves.toBe(false);
  });

  it('[10 §3] the 10 001st key of a namespace is bad-payload; overwrite still works', async () => {
    seed(env.path, keys(9_999));
    const caller = await start();

    await expect(caller.ask('set', { key: 'last', value: 1 })).resolves.toMatchObject(ok);
    await expect(caller.ask('set', { key: 'over', value: 1 })).resolves.toMatchObject(badPayload);
    await expect(caller.ask('set', { key: 'k0', value: 2 })).resolves.toMatchObject(ok);
    await expect(caller.client.has('over')).resolves.toBe(false);

    await caller.client.delete('k0');
    await expect(caller.ask('set', { key: 'over', value: 1 })).resolves.toMatchObject(ok);
  });

  it('[10 §3] the key limit is per namespace and counts both files', async () => {
    seed(env.path, keys(9_999));
    seed(secretsPath(env.path), [{ namespace: 'driver.x', key: 'secret', value: 1 }]);
    const store = await env.start();
    const full = store.caller('driver', 'x');

    await expect(full.ask('set', { key: 'over', value: 1 })).resolves.toMatchObject(badPayload);
    await expect(
      full.ask('set', { key: 'over', value: 1, sensitive: true }),
    ).resolves.toMatchObject(badPayload);
    // A move between the files adds no key.
    await expect(full.ask('set', { key: 'k0', value: 1, sensitive: true })).resolves.toMatchObject(
      ok,
    );
    await expect(full.ask('set', { key: 'secret', value: 2 })).resolves.toMatchObject(ok);
    await expect(
      store.caller('api', 'x').ask('set', { key: 'over', value: 1 }),
    ).resolves.toMatchObject(ok);
  });

  it('[10 §3] a batch with a value over the limit is bad-payload and writes nothing', async () => {
    const caller = await start();

    await expect(
      caller.ask('batch', {
        ops: [
          { op: 'set', key: 'a', value: 1 },
          { op: 'set', key: 'b', value: tooLarge },
        ],
      }),
    ).resolves.toMatchObject(badPayload);

    await expect(caller.client.list()).resolves.toEqual([]);
    expect(rows(env.path)).toEqual([]);
  });

  it('[10 §3] a batch over the key limit is bad-payload and writes nothing', async () => {
    seed(env.path, keys(9_999));
    const caller = await start();

    await expect(
      caller.ask('batch', {
        ops: [
          { op: 'set', key: 'k0', value: 2 },
          { op: 'set', key: 'new-1', value: 2 },
          { op: 'set', key: 'new-2', value: 2 },
        ],
      }),
    ).resolves.toMatchObject(badPayload);

    await expect(caller.client.get('k0')).resolves.toBe(1);
    await expect(caller.client.has('new-1')).resolves.toBe(false);
    expect(rows(env.path)).toHaveLength(9_999);
  });
});
