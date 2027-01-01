import type { Value } from '@kapsle/module-sdk';
import { describe, expect, it, onTestFinished } from 'vitest';

import { openTab, openUser, SHARED, USER, written } from './testing/client-data-fixtures.js';
import { createInspectorFixture, type InspectorFixture } from './testing/inspector-fixtures.js';

type Stored = Readonly<Record<string, Value>>;

/** Configured, without plugins; removed at the end of the test. */
async function start(stored: Stored = {}): Promise<InspectorFixture> {
  const inspector = await createInspectorFixture([], stored);
  onTestFinished(inspector.remove);
  await inspector.extension.configure?.();
  return inspector;
}

const ANN = 'user:ann';
const BOB = 'user:bob';
const userKey = (principal: string, key: string): string =>
  `ext.inspector.user.${principal}/${key}`;
const sharedKey = (key: string): string => `ext.inspector.shared.${key}`;

const KIB = 1024;
/** A value whose JSON has `bytes` bytes. */
const sized = (bytes: number): string => 'a'.repeat(bytes - 2);

/** `count` small keys of ann, `k0` the first. */
const manyKeys = (count: number): Stored =>
  Object.fromEntries(Array.from({ length: count }, (_, i) => [userKey(ANN, `k${String(i)}`), i]));

/** 240 KiB of ann, `big0` to `big3`. */
const ALMOST_FULL: Stored = Object.fromEntries(
  ['big0', 'big1', 'big2', 'big3'].map((key) => [userKey(ANN, key), sized(60 * KIB)]),
);

const LIMIT = { error: { kind: 'inspector', code: 'limit-exceeded' } };
const NO_USER = { error: { kind: 'inspector', code: 'no-user' } };
const UNKNOWN = { error: { kind: 'unknown-address' } };

/** What holds for the data of a user and for the shared data. */
const both = [
  { name: 'user', prefix: USER, stored: (key: string) => userKey(ANN, key) },
  { name: 'shared', prefix: SHARED, stored: sharedKey },
];

/** The names of a list, whose order the design leaves open. */
const names = (answer: object): unknown =>
  'body' in answer && Array.isArray(answer.body) ? answer.body.map(String).sort() : answer;

describe('the addresses', () => {
  it('[34 §5] the four are declared with their methods and access', async () => {
    const { extension } = await start();
    const declared = (extension.apiAddresses ?? []).map((decl) => ({
      ...decl,
      methods: [...decl.methods].sort(),
    }));
    const methods = ['GET', 'SET', 'SUBSCRIBE'];

    expect(declared).toHaveLength(4);
    expect(declared).toEqual(
      expect.arrayContaining([
        { pattern: USER, methods: ['GET'], self: true },
        { pattern: `${USER}.*`, methods, self: true },
        { pattern: SHARED, methods: ['GET'], access: { read: 'view' } },
        { pattern: `${SHARED}.*`, methods, access: { read: 'view', write: 'administer' } },
      ]),
    );
  });

  it('[34 §5] any other method is unknown-address', async () => {
    const tab = await openUser(await start(), ANN);

    for (const list of [USER, SHARED]) {
      expect(await tab.get(list), list).toEqual({ body: [] });
      expect(await tab.set(list, 1), list).toMatchObject(UNKNOWN);
      expect(await tab.request('SUBSCRIBE', list), list).toMatchObject(UNKNOWN);
    }
    for (const address of [USER, SHARED, `${USER}.menu`, `${SHARED}.menu`]) {
      expect(await tab.request('CALL', address, 1), address).toMatchObject(UNKNOWN);
    }
  });
});

describe.each(both)('a value of $name data', ({ prefix, stored }) => {
  it.each<readonly [string, Value]>([
    ['an object', { pinned: ['dali1', 'ext1'] }],
    ['an array', [1, 'two', { three: 3 }]],
    ['a string', 'dark'],
    ['an empty string', ''],
    ['false', false],
    ['0', 0],
  ])('[34 §5] a SET echoes %s and a GET gives it back', async (_title, value) => {
    const inspector = await start();
    const tab = await openUser(inspector, ANN);

    expect(await tab.set(`${prefix}.menu`, value)).toEqual({ body: value });
    expect(await tab.get(`${prefix}.menu`)).toEqual({ body: value });
    expect(inspector.kv.data.get(stored('menu'))).toEqual(value);
  });

  it('[34-02-03 §12] a SET of null removes the key', async () => {
    const inspector = await start({ [stored('menu')]: 1, [stored('other')]: 2 });
    const tab = await openUser(inspector, ANN);
    expect(await tab.get(`${prefix}.menu`)).toEqual({ body: 1 });

    expect(await tab.set(`${prefix}.menu`, null)).toEqual({ body: null });

    expect(written(inspector.kv).data).toEqual({ [stored('other')]: 2 });
    expect(await tab.get(`${prefix}.menu`)).toEqual({ body: null });
    expect(await tab.get(prefix)).toEqual({ body: ['other'] });
  });

  it('[34 §5] a key never set reads null, and a SET of null on it is ok', async () => {
    const inspector = await start();
    const tab = await openUser(inspector, ANN);

    expect(await tab.get(`${prefix}.menu`)).toEqual({ body: null });
    expect(await tab.set(`${prefix}.menu`, null)).toEqual({ body: null });
    expect(written(inspector.kv).data).toEqual({});
  });

  it('[34 §5] a SET without a payload is refused and removes nothing', async () => {
    const inspector = await start({ [stored('menu')]: 1 });
    const tab = await openUser(inspector, ANN);

    expect(await tab.request('SET', `${prefix}.menu`)).toHaveProperty('error');
    expect(written(inspector.kv)).toEqual({ data: { [stored('menu')]: 1 }, writes: 0 });
  });

  it('[34 §5] null inside a value is kept', async () => {
    const inspector = await start();
    const tab = await openUser(inspector, ANN);
    const value = { a: null, b: [null, 1] };

    expect(await tab.set(`${prefix}.menu`, value)).toEqual({ body: value });
    expect(await tab.get(`${prefix}.menu`)).toEqual({ body: value });
    expect(inspector.kv.data.get(stored('menu'))).toEqual(value);
  });
});

describe.each(both)('a key of $name data', ({ prefix }) => {
  it('[34-02-03 §12] the driver id `PLC` is accepted, and is not the key `plc`', async () => {
    const tab = await openUser(await start(), ANN);

    expect(await tab.set(`${prefix}.PLC`, 'upper')).toEqual({ body: 'upper' });
    expect(await tab.get(`${prefix}.plc`)).toEqual({ body: null });
    expect(await tab.set(`${prefix}.plc`, 'lower')).toEqual({ body: 'lower' });
    expect(await tab.get(`${prefix}.PLC`)).toEqual({ body: 'upper' });
    expect(names(await tab.get(prefix))).toEqual(['PLC', 'plc']);
  });

  it('[34 §5] one with dots is one key', async () => {
    const tab = await openUser(await start(), ANN);

    expect(await tab.set(`${prefix}.settings.l10n.lang`, 'cs')).toEqual({ body: 'cs' });
    expect(await tab.get(prefix)).toEqual({ body: ['settings.l10n.lang'] });
    expect(await tab.get(`${prefix}.settings`)).toEqual({ body: null });
  });
});

describe('the stored keys', () => {
  it('[34 §5] they are under the principal and a slash, or under `shared`', async () => {
    const inspector = await start();
    const tab = await openUser(inspector, 'user:u-42');

    await tab.set(`${USER}.menu`, 1);
    await tab.set(`${SHARED}.x`, 2);

    expect(written(inspector.kv).data).toEqual({
      'ext.inspector.user.user:u-42/menu': 1,
      'ext.inspector.shared.x': 2,
    });
  });

  it('[34 §5] the shared list has the names of the shared keys only', async () => {
    const others = { [userKey(ANN, 'menu')]: 1, 'ext.other.shared.x': 2, 'shared.y': 3 };
    const empty = await openUser(await start(others), ANN);
    expect(await empty.get(SHARED)).toEqual({ body: [] });

    const shared = { [sharedKey('apps.old')]: 4, [sharedKey('tiles')]: 5 };
    const tab = await openUser(await start({ ...others, ...shared }), ANN);
    expect(names(await tab.get(SHARED))).toEqual(['apps.old', 'tiles']);
  });
});

describe('the user', () => {
  it('[34-02-03 §12] the list has only the keys of the caller, also for `jan` and `jan.novak`', async () => {
    const inspector = await start({ [sharedKey('tiles')]: 1 });
    const jan = await openUser(inspector, 'user:jan');
    const novak = await openUser(inspector, 'user:jan.novak');
    expect(await jan.get(USER)).toEqual({ body: [] });

    await jan.set(`${USER}.menu`, 1);
    await jan.set(`${USER}.range`, 2);
    await novak.set(`${USER}.menu`, 3);
    await novak.set(`${USER}.theme`, 4);

    expect(names(await jan.get(USER))).toEqual(['menu', 'range']);
    expect(names(await novak.get(USER))).toEqual(['menu', 'theme']);
  });

  it('[34 §5] `jan` with `novak.menu` is not `jan.novak` with `menu`', async () => {
    const inspector = await start();
    const jan = await openUser(inspector, 'user:jan');
    const novak = await openUser(inspector, 'user:jan.novak');

    await jan.set(`${USER}.novak.menu`, 'of jan');
    expect(await novak.get(`${USER}.menu`)).toEqual({ body: null });
    await novak.set(`${USER}.menu`, 'of jan.novak');

    expect(await jan.get(`${USER}.novak.menu`)).toEqual({ body: 'of jan' });
    expect(await novak.get(`${USER}.menu`)).toEqual({ body: 'of jan.novak' });
  });

  it('[34-02-03 §12] `user:x` and `client:x` each have their own data', async () => {
    const inspector = await start();
    const user = await openUser(inspector, 'user:x');
    const client = await openUser(inspector, 'client:x');

    await user.set(`${USER}.menu`, 'user');
    expect(await client.get(USER)).toEqual({ body: [] });
    await client.set(`${USER}.menu`, 'client');

    expect(await user.get(`${USER}.menu`)).toEqual({ body: 'user' });
    expect(await client.get(`${USER}.menu`)).toEqual({ body: 'client' });
  });

  it('[34 §5] without an auth extension user data is no-user, shared is served', async () => {
    const inspector = await start({ [userKey(ANN, 'menu')]: 1, [sharedKey('tiles')]: 2 });
    const tab = await openTab(inspector);
    const before = written(inspector.kv);

    expect(await tab.get(USER)).toMatchObject(NO_USER);
    expect(await tab.get(`${USER}.menu`)).toMatchObject(NO_USER);
    expect(await tab.set(`${USER}.menu`, 3)).toMatchObject(NO_USER);
    expect(await tab.set(`${USER}.menu`, null)).toMatchObject(NO_USER);
    expect(await tab.request('SUBSCRIBE', `${USER}.menu`)).toEqual({ body: null });
    expect(tab.events(`${USER}.menu`)).toMatchObject([NO_USER]);
    expect(written(inspector.kv)).toEqual(before);

    expect(await tab.get(`${SHARED}.tiles`)).toEqual({ body: 2 });
    expect(await tab.get(SHARED)).toEqual({ body: ['tiles'] });
    expect(await tab.set(`${SHARED}.tiles`, 4)).toEqual({ body: 4 });
  });

  it.each<readonly [string, Value]>([
    ['no principal', { level: 'l1' }],
    ['a number as principal', { principal: 5 }],
    ['an object as principal', { principal: { id: 'ann' } }],
    ['only a string', ANN],
    ['null', null],
  ])('[30 §9.1] `state.auth` with %s: no user data is served or written', async (_title, auth) => {
    // where a principal made into a text would lead
    const ids = ['undefined', 'null', '5', '[object Object]', ANN];
    const inspector = await start(Object.fromEntries(ids.map((id) => [userKey(id, 'menu'), 1])));
    const tab = await openTab(inspector, auth);
    const before = written(inspector.kv);

    expect(await tab.get(USER)).toHaveProperty('error');
    expect(await tab.get(`${USER}.menu`)).toHaveProperty('error');
    expect(await tab.set(`${USER}.menu`, 2)).toHaveProperty('error');
    await tab.request('SUBSCRIBE', `${USER}.menu`);
    expect(tab.events(`${USER}.menu`)).toMatchObject([{ error: {} }]);
    expect(written(inspector.kv)).toEqual(before);

    expect(await tab.get(SHARED)).toEqual({ body: [] });
  });
});

describe.each(both)('a limit of $name data', ({ prefix, stored }) => {
  it('[34 §5] a value of 64 KiB is accepted, one byte more is refused', async () => {
    const inspector = await start();
    const tab = await openUser(inspector, ANN);
    const most = sized(64 * KIB);

    expect(await tab.set(`${prefix}.most`, most)).toEqual({ body: most });
    const before = written(inspector.kv);
    expect(await tab.set(`${prefix}.more`, sized(64 * KIB + 1))).toMatchObject(LIMIT);
    expect(await tab.set(`${prefix}.most`, sized(64 * KIB + 1))).toMatchObject(LIMIT);
    expect(written(inspector.kv)).toEqual(before);
  });

  it('[34 §5] the size is in bytes, not in characters', async () => {
    const inspector = await start();
    const tab = await openUser(inspector, ANN);
    const fits = 'á'.repeat(30 * KIB);

    expect(await tab.set(`${prefix}.fits`, fits)).toEqual({ body: fits });
    const before = written(inspector.kv);
    expect(await tab.set(`${prefix}.more`, 'á'.repeat(40 * KIB))).toMatchObject(LIMIT);
    expect(written(inspector.kv)).toEqual(before);
  });

  it('[34 §5] a key of 128 characters is accepted, 129 are refused', async () => {
    const inspector = await start();
    const tab = await openUser(inspector, ANN);
    const longest = 'k'.repeat(128);

    expect(await tab.set(`${prefix}.${longest}`, 1)).toEqual({ body: 1 });
    const before = written(inspector.kv);
    expect(before.data).toEqual({ [stored(longest)]: 1 });
    expect(await tab.set(`${prefix}.${longest}k`, 1)).toMatchObject(LIMIT);
    expect(written(inspector.kv)).toEqual(before);
  });

  it.each(['a/b', 'a b', 'á'])('[34 §5] the key `%s` is refused', async (key) => {
    const inspector = await start();
    const tab = await openUser(inspector, ANN);

    expect(await tab.set(`${prefix}.${key}`, 1)).toMatchObject(LIMIT);
    expect(written(inspector.kv)).toEqual({ data: {}, writes: 0 });
  });

  // an address with a `:` is not the api's, so it never gets to the limits
  it('[33 §4] a key with a `:` is unknown-address', async () => {
    const inspector = await start();
    const tab = await openUser(inspector, ANN);

    expect(await tab.set(`${prefix}.a:b`, 1)).toMatchObject(UNKNOWN);
    expect(written(inspector.kv)).toEqual({ data: {}, writes: 0 });
  });
});

describe('the totals of a user', () => {
  it('[34 §5] the 64th key is accepted, the 65th is refused', async () => {
    const inspector = await start(manyKeys(63));
    const tab = await openUser(inspector, ANN);

    expect(await tab.set(`${USER}.last`, 1)).toEqual({ body: 1 });
    const before = written(inspector.kv);
    expect(await tab.set(`${USER}.more`, 1)).toMatchObject(LIMIT);
    expect(written(inspector.kv)).toEqual(before);
  });

  it('[34 §5] at 64 keys one can be replaced, and removing one makes room', async () => {
    const tab = await openUser(await start(manyKeys(64)), ANN);

    expect(await tab.set(`${USER}.k0`, 'new')).toEqual({ body: 'new' });
    expect(await tab.set(`${USER}.more`, 1)).toMatchObject(LIMIT);
    expect(await tab.set(`${USER}.k0`, null)).toEqual({ body: null });
    expect(await tab.set(`${USER}.more`, 1)).toEqual({ body: 1 });
  });

  // whether the names of the keys count is open, so the sizes stay 1 KiB away from the limit
  it('[34 §5] over 256 KiB is refused, and a replaced value counts once', async () => {
    const inspector = await start(ALMOST_FULL);
    const tab = await openUser(inspector, ANN);
    const replaced = 'b'.repeat(60 * KIB - 2);
    const small = sized(3 * KIB);

    expect(await tab.set(`${USER}.big0`, replaced)).toEqual({ body: replaced });
    expect(await tab.set(`${USER}.rest`, sized(14 * KIB))).toEqual({ body: sized(14 * KIB) });

    const before = written(inspector.kv);
    expect(await tab.set(`${USER}.more`, small)).toMatchObject(LIMIT);
    expect(await tab.set(`${USER}.rest`, sized(17 * KIB))).toMatchObject(LIMIT);
    expect(written(inspector.kv)).toEqual(before);

    expect(await tab.set(`${USER}.big0`, null)).toEqual({ body: null });
    expect(await tab.set(`${USER}.more`, small)).toEqual({ body: small });
  });

  it.each<readonly [string, Stored]>([
    ['64 keys', manyKeys(64)],
    ['240 KiB', ALMOST_FULL],
  ])('[34 §5] one at %s stops neither another user nor shared', async (_title, stored) => {
    const big = sized(60 * KIB);
    const inspector = await start(stored);
    const ann = await openUser(inspector, ANN);
    const bob = await openUser(inspector, BOB);

    expect(await ann.set(`${USER}.more`, big)).toMatchObject(LIMIT);
    expect(await bob.set(`${USER}.more`, big)).toEqual({ body: big });
    expect(await ann.set(`${SHARED}.more`, big)).toEqual({ body: big });
  });

  it.each<readonly [string, Stored, Value]>([
    ['63 keys', manyKeys(63), 1],
    ['240 KiB', ALMOST_FULL, sized(10 * KIB)],
  ])('[34 §5] of two SETs at once at %s one is refused', async (_title, stored, value) => {
    const inspector = await start(stored);
    const one = await openUser(inspector, ANN);
    const two = await openUser(inspector, ANN);

    const answers = await Promise.all([
      one.set(`${USER}.one`, value),
      two.set(`${USER}.two`, value),
    ]);

    expect(answers.filter((answer) => 'body' in answer)).toEqual([{ body: value }]);
    expect(answers.filter((answer) => 'error' in answer)).toMatchObject([LIMIT]);
    expect(inspector.kv.data.size).toBe(Object.keys(stored).length + 1);
  });
});

describe('the events', () => {
  it('[34 §5] a shared SET reaches every session subscribed to that address', async () => {
    const inspector = await start({ [sharedKey('tiles')]: 'old' });
    const ann = await openUser(inspector, ANN);
    const bob = await openUser(inspector, BOB);
    const anonymous = await openTab(inspector);
    const silent = await openUser(inspector, BOB);
    for (const tab of [ann, bob, anonymous]) await tab.request('SUBSCRIBE', `${SHARED}.tiles`);
    await bob.request('SUBSCRIBE', `${SHARED}.other`);

    await ann.set(`${SHARED}.tiles`, 'new');

    for (const tab of [ann, bob, anonymous]) {
      expect(tab.events(`${SHARED}.tiles`)).toEqual([{ value: 'old' }, { value: 'new' }]);
    }
    expect(bob.events(`${SHARED}.other`)).toEqual([{ value: null }]);
    expect(silent.events(`${SHARED}.tiles`)).toEqual([]);
  });

  it('[34 §5] a user SET reaches only the subscribed sessions of that user', async () => {
    const inspector = await start({ [userKey(BOB, 'menu')]: 'of bob' });
    const address = `${USER}.menu`;
    const ann = await openUser(inspector, ANN);
    const second = await openUser(inspector, ANN);
    const bob = await openUser(inspector, BOB);
    const anonymous = await openTab(inspector);
    for (const tab of [ann, second, bob, anonymous]) await tab.request('SUBSCRIBE', address);

    await ann.set(address, 'of ann');

    for (const tab of [ann, second]) {
      expect(tab.events(address)).toEqual([{ value: null }, { value: 'of ann' }]);
    }
    expect(bob.events(address)).toEqual([{ value: 'of bob' }]);
    expect(anonymous.events(address)).toMatchObject([NO_USER]);
  });

  it.each(both)('[34 §5] a SET of null of $name data is published', async ({ prefix, stored }) => {
    const inspector = await start({ [stored('menu')]: 1 });
    const tab = await openUser(inspector, ANN);
    await tab.request('SUBSCRIBE', `${prefix}.menu`);

    await tab.set(`${prefix}.menu`, null);

    expect(tab.events(`${prefix}.menu`)).toEqual([{ value: 1 }, { value: null }]);
  });

  it.each<readonly [string, Value, string]>([
    [`${USER}.menu`, sized(65 * KIB), 'limit-exceeded'],
    [`${SHARED}.menu`, sized(65 * KIB), 'limit-exceeded'],
    [`${SHARED}.apps`, [], 'invalid-instance'],
  ])('[34 §5] a refused SET of %s publishes nothing', async (address, value, code) => {
    const tab = await openUser(await start(), ANN);
    await tab.request('SUBSCRIBE', address);

    expect(await tab.set(address, value)).toMatchObject({ error: { kind: 'inspector', code } });

    expect(tab.events(address)).toEqual([{ value: null }]);
  });

  it.each(both)(
    '[33 §7] a failed write of $name data publishes nothing',
    async ({ prefix, stored }) => {
      const inspector = await start({ [stored('menu')]: 'old' });
      const tab = await openUser(inspector, ANN);
      await tab.request('SUBSCRIBE', `${prefix}.menu`);

      for (const value of ['new', null]) {
        // whichever of them the write uses
        for (const method of ['set', 'delete', 'batch'] as const) {
          inspector.kv.fail(method, { kind: 'internal-error', detail: 'the disk is full' });
        }
        expect(await tab.set(`${prefix}.menu`, value)).toHaveProperty('error');
      }

      expect(tab.events(`${prefix}.menu`)).toEqual([{ value: 'old' }]);
      expect(await tab.get(`${prefix}.menu`)).toEqual({ body: 'old' });
    },
  );
});
