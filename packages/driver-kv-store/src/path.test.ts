import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';

import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { databasePath } from './database-path.js';
import { describeStore, rows, secretsPath, seed, TestEnv } from './testing/store-fixtures.js';

let env: TestEnv;
/** A relative directory of this test only, so that a wrong base cannot meet another run's files. */
let relative: string;
beforeEach(() => {
  env = new TestEnv();
  relative = `relative-${basename(env.dir)}`;
});
afterEach(async () => {
  await env.close();
  // Where a driver that takes a relative path from the working directory leaves it.
  rmSync(resolve(relative), { recursive: true, force: true });
});

/** The body of an entry that names no `path`, as `main` decodes it. */
async function withoutPath() {
  const descriptor = await describeStore();
  return descriptor.config.codec.decode({});
}

const own = (key: string, value: unknown) => ({ namespace: 'driver.x', key, value });

describe('the database path', () => {
  it('[10 §6] without a path the file is <stateDir>/kv/kv.db', async () => {
    const store = await env.start(await withoutPath());

    await store.caller().client.set('k', 1);

    expect(rows(join(env.stateDir, 'kv', 'kv.db'))).toEqual([own('k', 1)]);
  });

  it('[10 §6] without a path the secrets file is beside it', async () => {
    const store = await env.start(await withoutPath());

    await store.caller().client.set('secret', 's', { sensitive: true });

    expect(rows(join(env.stateDir, 'kv', 'kv.secrets.db'))).toEqual([own('secret', 's')]);
  });

  it('[10 §6] a relative path is under stateDir at configure()', async () => {
    const file = join(env.stateDir, relative, 'a.db');
    mkdirSync(join(env.stateDir, relative), { recursive: true });
    seed(file, [own('there', 1)]);
    const store = await env.start({ path: join(relative, 'a.db') });
    const { client } = store.caller();

    await expect(client.get('there')).resolves.toBe(1);
    await client.set('secret', 's', { sensitive: true });
    expect(rows(secretsPath(file))).toEqual([own('secret', 's')]);
    expect(existsSync(resolve(relative))).toBe(false);
  });

  it('[10 §6] a relative path is under stateDir at reload', async () => {
    const file = join(env.stateDir, relative, 'next.db');
    mkdirSync(join(env.stateDir, relative), { recursive: true });
    seed(file, [own('there', 2)]);
    const store = await env.start();
    const { client } = store.caller();
    const next = { path: join(relative, 'next.db') };

    await store.prepareReload(next);
    await store.reload(next);

    await expect(client.get('there')).resolves.toBe(2);
    await client.set('secret', 's', { sensitive: true });
    expect(rows(secretsPath(file))).toEqual([own('secret', 's')]);
    expect(existsSync(resolve(relative))).toBe(false);
  });

  it('[10 §6] an absolute path is not taken from stateDir', () => {
    expect(databasePath('/data/a.db', '/state')).toBe('/data/a.db');
  });

  it('[10 §6] an absolute path is used as it is, at configure() and at reload', async () => {
    const next = { path: join(env.dir, 'next.db') };
    const store = await env.start();
    const { client } = store.caller();

    await client.set('first', 1);
    await store.prepareReload(next);
    await store.reload(next);
    await client.set('second', 2);

    expect(rows(env.path)).toEqual([own('first', 1)]);
    expect(rows(next.path)).toEqual([own('second', 2)]);
    expect(existsSync(env.stateDir)).toBe(false);
  });
});
