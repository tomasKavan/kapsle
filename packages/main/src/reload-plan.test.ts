import type { PluginRegistry, Value } from '@kapsle/module-sdk';
import { beforeAll, describe, expect, it } from 'vitest';

import type { LinkedInstance } from './link-instances.js';
import { mergeConfig } from './merge-config.js';
import type { ConfigContents } from './read-config.js';
import { computeReloadPlan, type InstanceKey, type ReloadConfig } from './reload-plan.js';
import { accepted } from './testing/config-fixtures.js';
import { checkContents, linked, moduleRegistry } from './testing/module-fixtures.js';

type Entries = Readonly<Record<string, Value>>;
type File = Partial<Readonly<Record<'main' | 'drivers' | 'apis', Entries>>>;

const ok = (more: Entries = {}) => ({ type: 'module-ok', name: 'x', ...more });
const api = (drivers: string[], more: Entries = {}) => ok({ drivers, ...more });
const boot = (enabled: string, body: Entries = {}): File => ({
  main: { bootstrap: { enabled, ...body } },
});

let registry: PluginRegistry;
beforeAll(async () => {
  registry = await moduleRegistry();
});

/** The config of a static and, when given, a dynamic content, as a reload compares it. */
async function load(staticFile: File, dynamicFile?: File): Promise<ReloadConfig> {
  const contents: ConfigContents = {
    staticContent: staticFile,
    dynamic: dynamicFile === undefined ? { state: 'off' } : { state: 'read', content: dynamicFile },
  };
  const { main } = accepted(mergeConfig(contents));
  const { drivers, apis } = linked(await checkContents(contents, registry));
  return { main, drivers, apis };
}

const planOf = (prev: ReloadConfig, next: ReloadConfig, failed: InstanceKey[] = []) =>
  computeReloadPlan(prev, next, registry, new Set(failed));

const plan = async (prev: File, next: File, failed: InstanceKey[] = []) =>
  planOf(await load(prev), await load(next), failed);

type Plan = ReturnType<typeof computeReloadPlan>;

const BUCKETS = ['removed', 'replaced', 'unchanged', 'changed', 'linksOnly', 'added'] as const;

/** Every bucket that holds `key`: a list, so a second one shows. */
const bucketsOf = (result: Plan, key: InstanceKey) =>
  BUCKETS.filter((bucket) => result[bucket].includes(key));

const linksOf = (result: Plan, key: InstanceKey) => result.links[key]?.map(String).sort();

const diffOf = (result: Plan, key: InstanceKey) => {
  const diff = result.linkDiffs[key];
  return (
    diff && {
      removed: diff.removed.map(String).sort(),
      added: diff.added.map(String).sort(),
    }
  );
};

describe('computeReloadPlan: the buckets', () => {
  it('[02 §10.5] removed: an entry gone from the new config', async () => {
    const result = await plan({ drivers: { A: ok() }, apis: { ws: api(['kv']) } }, {});

    expect(bucketsOf(result, 'drivers.A')).toEqual(['removed']);
    expect(bucketsOf(result, 'apis.ws')).toEqual(['removed']);
  });

  it('[02 §10.5] added: an entry the old config did not have', async () => {
    const result = await plan({}, { drivers: { A: ok() }, apis: { ws: api(['A']) } });

    expect(bucketsOf(result, 'drivers.A')).toEqual(['added']);
    expect(bucketsOf(result, 'apis.ws')).toEqual(['added']);
  });

  it('[02 §10.5] unchanged: `isConfigEqual` true and the same links', async () => {
    const file = {
      drivers: { A: ok({ marker: '1', peers: ['B'] }), B: ok() },
      apis: { ws: api(['A'], { marker: '1' }) },
    };

    const result = await plan(file, file);

    for (const key of ['drivers.A', 'drivers.B', 'apis.ws'] as const) {
      expect(bucketsOf(result, key)).toEqual(['unchanged']);
    }
  });

  it('[02 §10.5] changed: `isConfigEqual` false, by the `marker` of `module-ok`', async () => {
    const result = await plan(
      { drivers: { A: ok({ marker: '1' }) }, apis: { ws: api(['A'], { marker: '1' }) } },
      { drivers: { A: ok({ marker: '2' }) }, apis: { ws: api(['A'], { marker: '2' }) } },
    );

    expect(bucketsOf(result, 'drivers.A')).toEqual(['changed']);
    expect(bucketsOf(result, 'apis.ws')).toEqual(['changed']);
  });

  it('[02 §10.5] replaced by a changed `run`', async () => {
    const result = await plan(
      { drivers: { A: ok() } },
      { drivers: { A: ok({ run: 'child_process' }) } },
    );

    expect(bucketsOf(result, 'drivers.A')).toEqual(['replaced']);
  });

  it('[02 §10.5] replaced by a changed `type`', async () => {
    const result = await plan(
      { drivers: { A: ok() } },
      { drivers: { A: { type: 'kv-store', path: '/tmp/a.db' } } },
    );

    expect(bucketsOf(result, 'drivers.A')).toEqual(['replaced']);
  });

  it('[02 §10.5] replaced: an unchanged entry that is in `failed`', async () => {
    const file = { drivers: { A: ok(), B: ok() } };

    const result = await plan(file, file, ['drivers.A']);

    expect(bucketsOf(result, 'drivers.A')).toEqual(['replaced']);
    expect(bucketsOf(result, 'drivers.B')).toEqual(['unchanged']);
  });

  it('[02 §10.5] replaced by a resource that became `serial:` with no `run`', async () => {
    const result = await plan(
      { drivers: { A: ok({ resource: 'tcp:10.0.0.5:502' }) } },
      { drivers: { A: ok({ resource: 'serial:/dev/ttyUSB0' }) } },
    );

    expect(bucketsOf(result, 'drivers.A')).toEqual(['replaced']);
  });

  it("[02 §10.5] links-only: a driver added under an api with `'*'`", async () => {
    const apis = { all: api(['*']) };

    const result = await plan(
      { drivers: { A: ok() }, apis },
      { drivers: { A: ok(), B: ok() }, apis },
    );

    expect(bucketsOf(result, 'apis.all')).toEqual(['linksOnly']);
    expect(bucketsOf(result, 'drivers.A')).toEqual(['unchanged']);
    expect(bucketsOf(result, 'drivers.B')).toEqual(['added']);
  });

  it("[02 §7.1] links-only: a driver removed under an api with `'*'`", async () => {
    const apis = { all: api(['*']) };

    const result = await plan(
      { drivers: { A: ok(), B: ok() }, apis },
      { drivers: { A: ok() }, apis },
    );

    expect(bucketsOf(result, 'apis.all')).toEqual(['linksOnly']);
    expect(bucketsOf(result, 'drivers.B')).toEqual(['removed']);
  });

  it("[02 §7.1] links-only: an api's `drivers:` edited, its config equal", async () => {
    const drivers = { A: ok(), B: ok() };

    const result = await plan(
      { drivers, apis: { ws: api(['A']) } },
      { drivers, apis: { ws: api(['B']) } },
    );

    expect(bucketsOf(result, 'apis.ws')).toEqual(['linksOnly']);
  });

  it("[02 §7.1] unchanged: an api's `drivers:` reordered, the same resolved links", async () => {
    const drivers = { A: ok(), B: ok() };

    const result = await plan(
      { drivers, apis: { ws: api(['A', 'B']) } },
      { drivers, apis: { ws: api(['B', 'A']) } },
    );

    expect(bucketsOf(result, 'apis.ws')).toEqual(['unchanged']);
  });

  it('[02 §7.1] unchanged: the body differs, `isConfigEqual` of the decoded configs is true', async () => {
    const prev = await load({ drivers: { A: ok() } });
    const next = await load({ drivers: { A: ok({ port: 600 }) } });
    const calls: unknown[][] = [];
    const spied = (config: ReloadConfig): ReloadConfig => {
      const A = config.drivers['A'];
      if (A === undefined) throw new Error('no driver A');
      const module: LinkedInstance['module'] = {
        ...A.module,
        isConfigEqual: (a, b) => {
          calls.push([a, b]);
          return A.module.isConfigEqual(a, b);
        },
      };
      return { ...config, drivers: { ...config.drivers, A: { ...A, module } } };
    };

    const result = planOf(spied(prev), spied(next));

    expect(bucketsOf(result, 'drivers.A')).toEqual(['unchanged']);
    expect(calls).toEqual([[prev.drivers['A']?.config, next.drivers['A']?.config]]);
  });

  it('[02 §7.1] unchanged: an entry moved between the static and the dynamic file', async () => {
    const file = { drivers: { A: ok() }, apis: { ws: api(['A']) } };
    const inStatic = await load(file, {});
    const inDynamic = await load({}, file);

    for (const result of [planOf(inStatic, inDynamic), planOf(inDynamic, inStatic)]) {
      expect(bucketsOf(result, 'drivers.A')).toEqual(['unchanged']);
      expect(bucketsOf(result, 'apis.ws')).toEqual(['unchanged']);
    }
  });

  it.each<[string, Entries]>([
    ['`run`', ok({ marker: '2', run: 'child_process' })],
    ['`type`', { type: 'kv-store', path: '/tmp/a.db' }],
  ])('[02 §7.1] replaced, not changed: %s changed and `isConfigEqual` false', async (_, next) => {
    const result = await plan({ drivers: { A: ok({ marker: '1' }) } }, { drivers: { A: next } });

    expect(bucketsOf(result, 'drivers.A')).toEqual(['replaced']);
    expect(diffOf(result, 'drivers.A')).toBeUndefined();
  });

  it('[02 §7.1] replaced, not links-only: a `failed` instance whose links changed', async () => {
    const drivers = { A: ok(), B: ok() };

    const result = await plan(
      { drivers, apis: { ws: api(['A']) } },
      { drivers, apis: { ws: api(['B']) } },
      ['apis.ws'],
    );

    expect(bucketsOf(result, 'apis.ws')).toEqual(['replaced']);
    expect(diffOf(result, 'apis.ws')).toBeUndefined();
  });

  it('[02 §7.1] removed, not replaced: a `failed` instance whose entry is gone', async () => {
    const result = await plan({ drivers: { A: ok() } }, {}, ['drivers.A']);

    expect(bucketsOf(result, 'drivers.A')).toEqual(['removed']);
  });

  it.each<[InstanceKey, InstanceKey]>([
    ['drivers.x', 'apis.x'],
    ['apis.x', 'drivers.x'],
  ])('[02 §7.1] a driver and an api with one id: only `%s` failed', async (failed, other) => {
    const file = { drivers: { x: ok() }, apis: { x: api(['x']) } };

    const result = await plan(file, file, [failed]);

    expect(bucketsOf(result, failed)).toEqual(['replaced']);
    expect(bucketsOf(result, other)).toEqual(['unchanged']);
  });
});

describe('computeReloadPlan: left-out entries and `kv`', () => {
  const gone = { type: 'module-gone' };

  it('[02 §7] added: a left-out entry that is now valid', async () => {
    const prev = await load({}, { drivers: { A: gone }, apis: { ws: gone } });
    const next = await load({}, { drivers: { A: ok() }, apis: { ws: api(['A']) } });

    const result = planOf(prev, next);

    expect(bucketsOf(result, 'drivers.A')).toEqual(['added']);
    expect(bucketsOf(result, 'apis.ws')).toEqual(['added']);
  });

  it('[02 §7] the left-out driver returns: its dynamic dependent is unchanged', async () => {
    const apis = { ws: api(['A']) };
    const prev = await load({}, { drivers: { A: gone, B: ok({ peers: ['A'] }) }, apis });
    const next = await load({}, { drivers: { A: ok(), B: ok({ peers: ['A'] }) }, apis });

    const result = planOf(prev, next);

    expect(bucketsOf(result, 'drivers.A')).toEqual(['added']);
    expect(bucketsOf(result, 'drivers.B')).toEqual(['unchanged']);
    expect(bucketsOf(result, 'apis.ws')).toEqual(['unchanged']);
  });

  it.each<[string, Entries]>([
    ['changed', { path: '/tmp/kv.db' }],
    ['replaced', { run: 'child_process' }],
  ])('[02 §5] the `kv` entry removed: %s, never removed, no one relinked', async (bucket, kv) => {
    const rest = { A: ok() };
    const apis = { ws: api(['A', 'kv']) };

    const result = await plan(
      { drivers: { ...rest, kv: { type: 'kv-store', ...kv } }, apis },
      { drivers: rest, apis },
    );

    expect(bucketsOf(result, 'drivers.kv')).toEqual([bucket]);
    expect(bucketsOf(result, 'drivers.A')).toEqual(['unchanged']);
    expect(bucketsOf(result, 'apis.ws')).toEqual(['unchanged']);
  });
});

describe('computeReloadPlan: `main.bootstrap`', () => {
  const KEY = 'apis.bootstrap';
  const body = { port: 8080, tls: { cert: 'a' } };

  it.each<[string, File, File]>([
    ['`main.bootstrap` appears', {}, boot('auto', body)],
    ['`enabled` leaves `off`', boot('off', body), boot('always', body)],
  ])('[02 §7.1] bootstrap added: %s, linked to `main` and `kv`', async (_, prev, next) => {
    const result = await plan(prev, next);

    expect(bucketsOf(result, KEY)).toEqual(['added']);
    expect(linksOf(result, KEY)).toEqual(['kv', 'main']);
  });

  it.each<[string, File]>([
    ['`main.bootstrap` is gone', {}],
    ['`enabled: off`', boot('off', body)],
  ])('[02 §7.1] bootstrap removed: %s', async (_, next) => {
    const result = await plan(boot('auto', body), next);

    expect(bucketsOf(result, KEY)).toEqual(['removed']);
  });

  it.each<[string, File]>([
    ['its body', boot('auto', { ...body, tls: { cert: 'b' } })],
    ['`enabled`', boot('always', body)],
  ])('[02 §7.1] bootstrap changed: %s', async (_, next) => {
    const result = await plan(boot('auto', body), next);

    expect(bucketsOf(result, KEY)).toEqual(['changed']);
    expect(linksOf(result, KEY)).toEqual(['kv', 'main']);
    expect(diffOf(result, KEY)).toEqual({ removed: [], added: [] });
  });

  it('[02 §7.1] bootstrap unchanged: `main.bootstrap` is the same', async () => {
    const result = await plan(boot('auto', body), boot('auto', body));

    expect(bucketsOf(result, KEY)).toEqual(['unchanged']);
  });

  it.each<[string, File, File]>([
    ['never there', {}, {}],
    ['`off` in both, its body edited', boot('off', body), boot('off', { port: 1 })],
    ['absent, then `off`', {}, boot('off', body)],
  ])('[02 §7.1] bootstrap is not in the plan when %s', async (_, prev, next) => {
    const result = await plan(prev, next);

    expect(bucketsOf(result, KEY)).toEqual([]);
  });

  it('[02 §7.1] bootstrap replaced: unchanged and in `failed`', async () => {
    const result = await plan(boot('auto', body), boot('auto', body), [KEY]);

    expect(bucketsOf(result, KEY)).toEqual(['replaced']);
    expect(linksOf(result, KEY)).toEqual(['kv', 'main']);
  });

  it('[02 §7.1] other `main:` keys, `dynamicConfig` included, move no instance', async () => {
    const file = { drivers: { A: ok() }, apis: { ws: api(['A']) } };
    const bootstrap = { enabled: 'auto', ...body };

    const result = await plan(
      { ...file, main: { bootstrap } },
      {
        ...file,
        main: {
          bootstrap,
          dynamicConfig: true,
          keepRevisions: 3,
          logging: { level: 'debug' },
          plugins: { registry: 'https://example.invalid', locked: true },
        },
      },
    );

    for (const key of ['drivers.A', 'apis.ws', KEY] as const) {
      expect(bucketsOf(result, key)).toEqual(['unchanged']);
    }
  });
});

describe('computeReloadPlan: links', () => {
  const drivers = { B: ok(), C: ok(), D: ok() };

  it("[05 §10] a changed driver's diff is the removed and added `declaredLinks`", async () => {
    const result = await plan(
      { drivers: { ...drivers, A: ok({ marker: '1', peers: ['B', 'C'] }) } },
      { drivers: { ...drivers, A: ok({ marker: '2', peers: ['C', 'D'] }) } },
    );

    expect(bucketsOf(result, 'drivers.A')).toEqual(['changed']);
    expect(diffOf(result, 'drivers.A')).toEqual({ removed: ['B'], added: ['D'] });
    expect(linksOf(result, 'drivers.A')).toEqual(['C', 'D', 'kv']);
  });

  it("[05 §10] a changed api's diff is the removed and added `drivers:`", async () => {
    const result = await plan(
      { drivers, apis: { ws: api(['B', 'C'], { marker: '1' }) } },
      { drivers, apis: { ws: api(['C', 'D'], { marker: '2' }) } },
    );

    expect(bucketsOf(result, 'apis.ws')).toEqual(['changed']);
    expect(diffOf(result, 'apis.ws')).toEqual({ removed: ['B'], added: ['D'] });
    expect(linksOf(result, 'apis.ws')).toEqual(['C', 'D', 'kv']);
  });

  it("[05 §10] a links-only api's diff is the removed and added links", async () => {
    const apis = { all: api(['*']) };

    const result = await plan(
      { drivers: { B: ok(), C: ok() }, apis },
      { drivers: { C: ok(), D: ok() }, apis },
    );

    expect(bucketsOf(result, 'apis.all')).toEqual(['linksOnly']);
    expect(diffOf(result, 'apis.all')).toEqual({ removed: ['B'], added: ['D'] });
    expect(linksOf(result, 'apis.all')).toEqual(['C', 'D', 'kv']);
  });

  it('[05 §10] added, replaced, changed and links-only carry the whole new list', async () => {
    const result = await plan(
      {
        drivers: { B: ok(), R: ok({ peers: ['B'] }), M: ok({ marker: '1', peers: ['B'] }) },
        apis: { links: api(['B']), same: api(['B']), gone: api(['B']) },
      },
      {
        drivers: {
          B: ok(),
          R: ok({ peers: ['B'], run: 'child_process' }),
          M: ok({ marker: '2', peers: ['B'] }),
          N: ok({ peers: ['B'] }),
        },
        apis: { links: api(['B', 'N']), same: api(['B']) },
      },
    );

    // `kv` is `changed` here: the `isConfigEqual` of its fixture is always false
    expect(Object.keys(result.links).sort()).toEqual([
      'apis.links',
      'drivers.M',
      'drivers.N',
      'drivers.R',
      'drivers.kv',
    ]);
    expect(linksOf(result, 'drivers.N')).toEqual(['B', 'kv']);
    expect(linksOf(result, 'drivers.R')).toEqual(['B', 'kv']);
    expect(linksOf(result, 'drivers.M')).toEqual(['B', 'kv']);
    expect(linksOf(result, 'apis.links')).toEqual(['B', 'N', 'kv']);
    expect(linksOf(result, 'drivers.kv')).toEqual([]);
    expect(Object.keys(result.linkDiffs).sort()).toEqual(['apis.links', 'drivers.M', 'drivers.kv']);
  });
});

describe('computeReloadPlan: a pure function', () => {
  it('[02 §10.5] needs no Runner, modifies no input, puts each instance in one bucket', async () => {
    const prev = await load({
      ...boot('auto'),
      drivers: { A: ok(), C: ok({ marker: '1' }), F: ok(), R: ok() },
      apis: { all: api(['*']), x: api(['A']) },
    });
    const next = await load({
      ...boot('always'),
      drivers: { B: ok(), C: ok({ marker: '2' }), F: ok(), R: ok({ run: 'child_process' }) },
      apis: { all: api(['*']), x: api(['C']) },
    });
    const failed = new Set<InstanceKey>(['drivers.F']);
    const snapshot = () => JSON.stringify([prev, next, [...failed]]);
    const before = snapshot();

    const result = computeReloadPlan(prev, next, registry, failed);

    expect(snapshot()).toBe(before);
    expect(BUCKETS.flatMap((bucket) => result[bucket]).sort()).toEqual([
      'apis.all',
      'apis.bootstrap',
      'apis.x',
      'drivers.A',
      'drivers.B',
      'drivers.C',
      'drivers.F',
      'drivers.R',
      'drivers.kv',
    ]);
  });
});
