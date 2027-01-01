import { Values, type Value } from '@kapsle/module-sdk';
import { describe, expect, it, onTestFinished } from 'vitest';

import { openUser, SHARED, USER, written, type Tab } from './testing/client-data-fixtures.js';
import {
  createInspectorFixture,
  type InspectorFixture,
  type PluginFixture,
} from './testing/inspector-fixtures.js';

const APPS = `${SHARED}.apps`;
const STORED = 'ext.inspector.shared.apps';

const config = Values.struct({
  inverter: Values.string({ maxLength: 8 }),
  panels: Values.optional(Values.uint8()),
});
const menu = { icon: 'sun' };

const PLUGINS: readonly PluginFixture[] = [
  {
    kind: 'inspector-app',
    id: 'acme.board',
    descriptor: { app: { instances: 'multi', config, menu } },
  },
  {
    kind: 'inspector-app',
    id: 'acme.single',
    descriptor: { app: { instances: 'single', config, menu } },
  },
  { kind: 'inspector-app', id: 'acme.fixed', descriptor: { app: { instances: 'fixed', menu } } },
  { kind: 'inspector-app', id: 'acme.broken', fails: true },
  { kind: 'inspector-driver', id: 'acme.view', descriptor: { for: 'dali' } },
];

type Members = Readonly<Record<string, Value>>;

/** An instance of the `multi` app that passes, with `more` over it. */
const board = (more: Members = {}): Members => ({
  app: 'acme.board',
  label: 'Roof',
  config: { inverter: 'inv1' },
  ...more,
});
const without = (member: string): Members =>
  Object.fromEntries(Object.entries(board()).filter(([name]) => name !== member));

const single = board({ app: 'acme.single' });
/** Broken: its config has no `inverter`. */
const unset = board({ config: {} });
/** Broken: its package was removed. */
const gone = board({ app: 'acme.gone', label: 'Yard', config: { x: 1 } });

interface Open {
  readonly inspector: InspectorFixture;
  readonly tab: Tab;
}

/** One session; `instances` are stored as `shared.apps`. */
async function open(instances?: Members): Promise<Open> {
  const stored = instances === undefined ? {} : { [STORED]: instances };
  const inspector = await createInspectorFixture(PLUGINS, stored);
  onTestFinished(inspector.remove);
  await inspector.extension.configure?.();
  return { inspector, tab: await openUser(inspector, 'user:ann') };
}

const anyMessage: unknown = expect.anything();
const issue = (code: string, ...path: readonly string[]): object => ({
  code,
  path,
  message: anyMessage,
});
const rule = (name: string): object => ({ ...issue('rule', 'app'), rule: name });

const UNSET = [issue('required', 'config', 'inverter')];
const GONE = [rule('unknown-app')];

/** The SET is refused, its `detail` has the instance `id`, and nothing is written. */
async function expectRefused({ inspector, tab }: Open, value: Value, id: string): Promise<void> {
  const before = written(inspector.kv);
  const detail: unknown = expect.stringContaining(id);
  expect(await tab.set(APPS, value)).toEqual({
    error: { kind: 'inspector', code: 'invalid-instance', detail },
  });
  expect(written(inspector.kv)).toEqual(before);
}

describe('a SET of app instances is refused', () => {
  it.each(['my roof', 'my.roof', 'střecha', 'a/b'])(
    '[34-02-03 §12] for the id `%s`',
    async (id) => {
      await expectRefused(await open(), { [id]: board() }, id);
    },
  );

  it.each<readonly [string, Value]>([
    ['no `app`', without('app')],
    ['no `label`', without('label')],
    ['no `config`', without('config')],
    ['a number as `app`', board({ app: 5 })],
    ['a number as `label`', board({ label: 5 })],
    ['a `label` without `en`', board({ label: { cs: 'Střecha' } })],
    ['an unknown member', board({ color: 'red' })],
    ['a string as the instance', 'acme.board'],
    ['an array as the instance', []],
    ['null as the instance', null],
  ])('[34-02-03 §12] for the shape: %s', async (_title, instance) => {
    await expectRefused(await open(), { roof: instance }, 'roof');
  });

  it.each([
    ['is unknown', 'acme.gone'],
    ['does not resolve', 'acme.broken'],
    ['is a plugin of another kind', 'acme.view'],
    ['is a name every object has', 'constructor'],
  ])('[34-02-03 §12] for an app that %s', async (_title, app) => {
    await expectRefused(await open(), { roof: board({ app }) }, 'roof');
  });

  it('[34-02-03 §12] for a `fixed` app', async () => {
    await expectRefused(await open(), { roof: board({ app: 'acme.fixed' }) }, 'roof');
  });

  it('[34-02-03 §12] for a second instance of a `single` app, not of a `multi` one', async () => {
    const opened = await open({ roof: single });
    await expectRefused(opened, { roof: single, yard: single }, 'yard');

    // another one in its place
    expect(await opened.tab.set(APPS, { yard: single })).toEqual({ body: { yard: single } });
    const two = { yard: single, one: board(), two: board() };
    expect(await opened.tab.set(APPS, two)).toEqual({ body: two });
  });

  it.each<readonly [string, Value]>([
    ['a required field is missing', {}],
    ['a field has a wrong type', { inverter: 5 }],
    ['a field is over its limit', { inverter: 'inverter1' }],
    ['a field is unknown', { inverter: 'inv1', color: 'red' }],
    ['it is no object', 'inv1'],
  ])('[34-02-03 §12] for a `config` that fails `app.config`: %s', async (_title, wrong) => {
    await expectRefused(await open(), { roof: board({ config: wrong }) }, 'roof');
  });

  it.each<readonly [string, Value]>([
    ['an array', [board()]],
    ['a string', 'roof'],
    ['a number', 5],
    ['false', false],
  ])('[34-02-03 §10.1] for a value that is %s', async (_title, value) => {
    const { inspector, tab } = await open({ roof: board() });
    const before = written(inspector.kv);

    expect(await tab.set(APPS, value)).toMatchObject({
      error: { kind: 'inspector', code: 'invalid-instance' },
    });
    expect(written(inspector.kv)).toEqual(before);
  });

  it('[34-02-03 §10.1] as a whole, when one new instance of two is wrong', async () => {
    await expectRefused(await open({ old: board() }), { roof: board(), yard: unset }, 'yard');
  });
});

describe('a SET beside a broken instance', () => {
  it('[34-02-03 §12] fixes one and leaves another as it was', async () => {
    const { inspector, tab } = await open({ roof: unset, yard: gone });

    expect(await tab.set(APPS, { roof: board(), yard: gone })).toEqual({
      body: { roof: board(), yard: { ...gone, issues: GONE } },
    });
    expect(inspector.kv.data.get(STORED)).toEqual({ roof: board(), yard: gone });
  });

  it('[34-02-03 §10.1] is refused for one that is changed and still broken', async () => {
    const opened = await open({ roof: unset, yard: gone });

    await expectRefused(opened, { roof: { ...unset, label: 'New' }, yard: gone }, 'roof');
    await expectRefused(opened, { roof: unset, yard: { ...gone, config: { x: 2 } } }, 'yard');
  });

  it('[34-02-03 §10.1] removes one while another stays', async () => {
    const { inspector, tab } = await open({ roof: unset, yard: gone });

    expect(await tab.set(APPS, { roof: unset })).toEqual({
      body: { roof: { ...unset, issues: UNSET } },
    });
    expect(inspector.kv.data.get(STORED)).toEqual({ roof: unset });
  });

  it('[34-02-03 §10.1] adds a good one', async () => {
    const { inspector, tab } = await open({ yard: gone });

    expect(await tab.set(APPS, { yard: gone, roof: board() })).toEqual({
      body: { yard: { ...gone, issues: GONE }, roof: board() },
    });
    expect(inspector.kv.data.get(STORED)).toEqual({ yard: gone, roof: board() });
  });

  it('[34 §5] of null removes all', async () => {
    const { inspector, tab } = await open({ roof: unset, yard: gone });

    expect(await tab.set(APPS, null)).toEqual({ body: null });
    expect(inspector.kv.data.has(STORED)).toBe(false);
    expect(await tab.get(APPS)).toEqual({ body: null });
  });

  it.each([`${SHARED}.boards`, `${SHARED}.apps.old`, `${USER}.apps`])(
    '[34 §5] of the other key %s is not checked',
    async (address) => {
      const { tab } = await open();

      expect(await tab.set(address, { roof: gone })).toEqual({ body: { roof: gone } });
      expect(await tab.get(address)).toEqual({ body: { roof: gone } });
    },
  );
});

describe('the `issues`', () => {
  it('[34-02-03 §12] a GET, the answer to a SET and both kinds of event carry them', async () => {
    const { inspector, tab } = await open({ roof: unset, yard: gone });
    const other = await openUser(inspector, 'user:bob');
    const before = { roof: { ...unset, issues: UNSET }, yard: { ...gone, issues: GONE } };
    const after = { ...before, added: board() };

    expect(await tab.get(APPS)).toEqual({ body: before });
    await other.request('SUBSCRIBE', APPS);
    expect(other.events(APPS)).toEqual([{ value: before }]);

    const sent = { roof: unset, yard: gone, added: board() };
    expect(await tab.set(APPS, sent)).toEqual({ body: after });
    expect(other.events(APPS)).toEqual([{ value: before }, { value: after }]);
  });

  it.each<readonly [string, string, Members, readonly object[]]>([
    ['the id', 'my roof', board(), [issue('pattern')]],
    ['a missing member', 'roof', without('label'), [issue('required', 'label')]],
    ['an unknown member', 'roof', board({ color: 'red' }), [issue('unknown-field', 'color')]],
    ['an unknown app, its config not checked', 'roof', gone, GONE],
    ['an app that does not resolve', 'roof', board({ app: 'acme.broken' }), GONE],
    ['a `fixed` app', 'roof', board({ app: 'acme.fixed' }), [rule('fixed-app')]],
    ['a config without a required field', 'roof', unset, UNSET],
    [
      'a config over a limit and with an unknown field',
      'roof',
      board({ config: { inverter: 'inverter1', color: 'red' } }),
      [issue('max-length', 'config', 'inverter'), issue('unknown-field', 'config', 'color')],
    ],
  ])('[34-02-03 §10.1] on read: %s', async (_title, id, instance, issues) => {
    const { tab } = await open({ [id]: instance });

    expect(await tab.get(APPS)).toEqual({ body: { [id]: { ...instance, issues } } });
  });

  it('[34-02-03 §10.1] both instances of an app that is now `single` are marked', async () => {
    const { tab } = await open({ roof: single, yard: single, other: board() });
    const marked = { ...single, issues: [rule('single-app')] };

    expect(await tab.get(APPS)).toEqual({
      body: { roof: marked, yard: marked, other: board() },
    });
  });

  it('[34-02-03 §12] an instance that passes has no `issues`', async () => {
    // `constructor`: a name every object has
    const good = { roof: board(), constructor: single };
    const { tab } = await open(good);

    const answer = await tab.get(APPS);

    expect(answer).toEqual({ body: good });
    expect(JSON.stringify(answer)).not.toContain('issues');
  });

  it('[34-02-03 §12] they are not stored, also after a SET of what was read', async () => {
    const stored = { roof: unset, yard: gone, good: board() };
    const { inspector, tab } = await open(stored);
    const read = await tab.get(APPS);
    if (!('body' in read)) throw new Error(`the GET was refused: ${read.error.kind}`);
    expect(JSON.stringify(read.body)).toContain('issues');

    expect(await tab.set(APPS, read.body)).toEqual(read);

    expect(inspector.kv.data.get(STORED)).toEqual(stored);
  });

  it('[34-02-03 §10.1] those a client made up are dropped and change no instance', async () => {
    const stored = { yard: gone, good: board() };
    const { inspector, tab } = await open(stored);
    const issues = [{ path: [], code: 'type', message: 'made up' }];

    const sent = {
      yard: { ...gone, issues },
      good: board({ issues }),
      added: board({ issues: 'none' }),
    };
    expect(await tab.set(APPS, sent)).toEqual({
      body: { yard: { ...gone, issues: GONE }, good: board(), added: board() },
    });
    expect(inspector.kv.data.get(STORED)).toEqual({ ...stored, added: board() });
  });
});
