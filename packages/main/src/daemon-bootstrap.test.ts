import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import type { MainControl } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { startDaemon, type Daemon, type DaemonStart } from './daemon.js';
import type { RunnerFactory } from './runner-factory.js';
import { FakeRunnerFactory } from './testing/fake-runner-factory.js';
import type { FakeRunner } from './testing/fake-runner.js';
import { installModules } from './testing/module-fixtures.js';

type Kind = 'driver' | 'api';
type Entry = Readonly<Record<string, unknown>>;
type Entries = Readonly<Record<string, Entry>>;
interface Config {
  readonly main?: Entry;
  readonly drivers?: Entries;
  readonly apis?: Entries;
}

let root: string;
let builtInRoot: string;
let stateDir: string;
let configDir: string;
let fake: FakeRunnerFactory;
let scripts: Map<string, (runner: FakeRunner) => void>;
let daemons: Daemon[];
let releases: (() => void)[];
let control: MainControl | undefined;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'kapsle-bootstrap-'));
  builtInRoot = join(root, 'node_modules');
  stateDir = join(root, 'state');
  configDir = join(root, 'config');
  await mkdir(stateDir);
  await mkdir(configDir);
  await installModules(builtInRoot, [
    'module-host',
    'module-kv-store',
    'module-main',
    'module-bootstrap',
    'module-ok',
  ]);
  // the fixture `kv-store` is never equal to itself; here `kv` must stay out of the reload plan
  const kv = join(builtInRoot, 'module-kv-store', 'dist', 'index.js');
  const source = await readFile(kv, 'utf8');
  await writeFile(kv, source.replace('() => false', '(prev, next) => prev.path === next.path'));
  fake = new FakeRunnerFactory();
  scripts = new Map();
  daemons = [];
  releases = [];
  control = undefined;
});

afterEach(async () => {
  for (const release of releases) release();
  await Promise.all(daemons.map((daemon) => daemon.stop()));
  await rm(root, { recursive: true, force: true });
});

/** The fake, with the script of a runner applied as it is spawned. */
const factory: RunnerFactory = {
  spawn: (descriptor, kind, id, type, placement, links) => {
    const runner = fake.spawn(descriptor, kind, id, type, placement, links);
    scripts.get(`${kind} ${id}`)?.(fake.runner(kind, id));
    return runner;
  },
};

// JSON is YAML
const writeStatic = (config: Config): Promise<void> =>
  writeFile(join(configDir, 'config.yaml'), JSON.stringify(config));

async function start(config: Config): Promise<DaemonStart> {
  await writeStatic(config);
  const result = await startDaemon(
    {
      builtInRoot,
      stateDir,
      configDir,
      kapsleVersion: '1.4.0',
      runtime: { mode: 'user', override: join(root, 'run') },
    },
    {
      stdout: new Writable({
        write(_chunk, _encoding, done) {
          done();
        },
      }),
      createRunnerFactory: (options) => {
        control = options.mainControl;
        return factory;
      },
    },
  );
  if (result.ok) daemons.push(result.daemon);
  return result;
}

async function started(config: Config): Promise<Daemon> {
  const result = await start(config);
  if (!result.ok) throw new Error(`not started: ${JSON.stringify(result)}`);
  return result.daemon;
}

async function applied(daemon: Daemon, config: Config): Promise<void> {
  await writeStatic(config);
  const result = await daemon.reload();
  expect(result.ok, JSON.stringify(result.issues)).toBe(true);
}

function mainControl(): MainControl {
  if (control === undefined) throw new Error('the factory got no mainControl');
  return control;
}

const spawnOf = (kind: Kind, id: string) =>
  fake.spawned.filter((spawn) => spawn.kind === kind && spawn.id === id);

/** `method kind id` of every call, in order. */
const calls = (): string[] => fake.calls.map((c) => `${c.method} ${c.kind} ${c.id}`);

/** What happens from now on. */
function mark() {
  const call = fake.calls.length;
  const spawn = fake.spawned.length;
  const of = (kind: Kind, id: string) =>
    fake.calls.slice(call).filter((c) => c.kind === kind && c.id === id);
  return {
    calls: () => calls().slice(call),
    spawned: () => fake.spawned.slice(spawn).map(({ kind, id }) => `${kind} ${id}`),
    of: (kind: Kind, id: string): string[] => of(kind, id).map((c) => c.method),
    args: (kind: Kind, id: string, method: string) =>
      of(kind, id)
        .filter((c) => c.method === method)
        .map((c) => c.args),
  };
}

/** Keeps `method` of one runner pending; the returned function lets it go. */
function held(kind: Kind, id: string, method: 'configure' | 'stop'): () => void {
  let release: (() => void) | undefined;
  scripts.set(`${kind} ${id}`, (runner) => {
    release = runner.hold(method);
  });
  const letGo = (): void => release?.();
  releases.push(letGo);
  return letGo;
}

async function until(check: () => void): Promise<void> {
  await vi.waitFor(check, { interval: 5 });
  // what would be called too early has had many turns by now
  for (let turn = 0; turn < 20; turn += 1) await new Promise((done) => setImmediate(done));
}

const ok = (name: string, keys: Entry = {}): Entry => ({ type: 'module-ok', name, ...keys });

/** A dynamic-mode config with `main.bootstrap`. */
const withBootstrap = (bootstrap: Entry, rest: Config = {}): Config => ({
  ...rest,
  main: { dynamicConfig: true, bootstrap },
});
const DYNAMIC: Config = { main: { dynamicConfig: true } };
const AUTO = { enabled: 'auto', listen: {} };
const DEFAULTS = { enabled: 'auto', listen: { host: '0.0.0.0', port: 8088 } };

const atBootstrap = (issues: readonly { readonly path: readonly unknown[] }[]) =>
  issues.map((issue) => issue.path.slice(0, 2));

describe('the main driver', () => {
  it.each([
    ['static', {}],
    ['dynamic', DYNAMIC],
  ])('[03 §2.1] `main` is always spawned, with a link to kv, in %s mode', async (_mode, config) => {
    await started(config);

    expect(spawnOf('driver', 'main')).toMatchObject([
      { type: 'main', placement: 'worker_thread', links: ['kv'] },
    ]);
    expect(fake.runner('driver', 'main').calls.map((c) => c.method)).toEqual([
      'configure',
      'start',
    ]);
    expect(fake.runner('driver', 'main').calls[0]?.args[0]).toEqual({});
  });

  it("[03 §2.1] `drivers: ['*', main]` links `main`", async () => {
    await started({
      drivers: { PLC: ok('plc') },
      apis: { ws: ok('ws', { drivers: ['*', 'main'] }) },
    });

    expect(spawnOf('driver', 'main')).toHaveLength(1);
    expect([...(spawnOf('api', 'ws')[0]?.links ?? [])].sort()).toEqual(['PLC', 'kv', 'main']);
  });

  it("[03 §2.1] `drivers: ['*']` does not link `main`", async () => {
    await started({ drivers: { PLC: ok('plc') }, apis: { ws: ok('ws', { drivers: ['*'] }) } });

    expect(spawnOf('driver', 'main')).toHaveLength(1);
    expect([...(spawnOf('api', 'ws')[0]?.links ?? [])].sort()).toEqual(['PLC', 'kv']);
  });

  it('[02 §7] `main` is configured before any start()', async () => {
    const release = held('driver', 'main', 'configure');

    const starting = start({ drivers: { PLC: ok('plc') } });
    await until(() => {
      expect(calls()).toContain('configure driver main');
      expect(calls()).toContain('configure driver PLC');
    });
    expect(calls().filter((call) => call.startsWith('start'))).toEqual([]);
    release();
    await starting;

    expect(calls()).toContain('start driver main');
  });

  it('[02 §7.1] a reload keeps `main` untouched; a new driver does not relink or reload it', async () => {
    const apis = { ws: ok('ws', { drivers: ['*', 'main'] }) };
    const daemon = await started({ apis });
    expect(spawnOf('driver', 'main')).toHaveLength(1);
    const since = mark();

    await applied(daemon, { apis });
    await applied(daemon, { drivers: { NEW: ok('new') }, apis });

    expect(since.spawned()).toEqual(['driver NEW']);
    expect(since.of('driver', 'main')).toEqual([]);
  });

  it('[03 §2.3] `drivers.main` is a builtin instance with no entry in the config reading', async () => {
    await started({});

    const { instances, config } = mainControl().snapshot();
    expect(instances.find((i) => i.key === 'drivers.main')).toMatchObject({
      id: 'main',
      kind: 'driver',
      type: 'main',
      source: 'builtin',
      links: ['kv'],
    });
    expect(Object.keys(config.drivers)).not.toContain('main');
  });
});

describe('the bootstrap api', () => {
  it.each(['auto', 'always'])(
    '[02 §7] `enabled: %s` spawns `bootstrap`, linked to `main` and kv',
    async (enabled) => {
      await started(withBootstrap({ enabled, listen: {} }));

      expect(spawnOf('api', 'bootstrap')).toMatchObject([
        { type: 'bootstrap', placement: 'worker_thread' },
      ]);
      expect([...(spawnOf('api', 'bootstrap')[0]?.links ?? [])].sort()).toEqual(['kv', 'main']);
      expect(fake.runner('api', 'bootstrap').calls.map((c) => c.method)).toEqual([
        'configure',
        'start',
      ]);
    },
  );

  it.each([
    ['no main.bootstrap', DYNAMIC],
    ['no `enabled`', withBootstrap({ listen: {} })],
    ['`enabled: off`', withBootstrap({ enabled: 'off' })],
    // nothing is checked and `dynamicConfig` is not needed
    ['`off` in static mode', { main: { bootstrap: { enabled: 'off', listen: { port: 0 } } } }],
  ])('[02 §7] with %s `bootstrap` is not spawned', async (_what, config) => {
    await started(config);

    expect(spawnOf('driver', 'main')).toHaveLength(1);
    expect(spawnOf('api', 'bootstrap')).toEqual([]);
  });

  it.each([
    [{ enabled: 'auto', listen: {} }, DEFAULTS],
    [
      { enabled: 'always', listen: { port: 9000 } },
      { enabled: 'always', listen: { host: '0.0.0.0', port: 9000 } },
    ],
  ])(
    '[02 §7] its config is main.bootstrap with `enabled`, defaults filled in: %j',
    async (bootstrap, config) => {
      await started(withBootstrap(bootstrap));

      expect(fake.runner('api', 'bootstrap').calls[0]?.args[0]).toEqual(config);
    },
  );

  it('[02 §7] a body that fails its value type: no start, an issue under main.bootstrap', async () => {
    const result = await start(withBootstrap({ enabled: 'auto', listen: { port: 0 } }));

    expect(result).toMatchObject({ ok: false, kind: 'config' });
    if (result.ok || result.kind !== 'config') return;
    expect(atBootstrap(result.issues)).toContainEqual(['main', 'bootstrap']);
    expect(fake.spawned).toEqual([]);
  });

  it.each(['auto', 'always'])(
    '[03 §2.4] `enabled: %s` without `dynamicConfig` is `bootstrap-needs-dynamic`',
    async (enabled) => {
      const result = await start({ main: { bootstrap: { enabled, listen: {} } } });

      expect(result).toMatchObject({ ok: false, kind: 'config' });
      if (result.ok || result.kind !== 'config') return;
      const found = result.issues.filter((issue) => issue.rule === 'bootstrap-needs-dynamic');
      expect(atBootstrap(found)).toEqual([['main', 'bootstrap']]);
      expect(fake.spawned).toEqual([]);
    },
  );

  it('[03 §2.3] `apis.bootstrap` is a builtin instance with no entry in the config reading', async () => {
    await started(withBootstrap(AUTO));

    const { instances, config } = mainControl().snapshot();
    const info = instances.find((i) => i.key === 'apis.bootstrap');
    expect(info).toMatchObject({
      id: 'bootstrap',
      kind: 'api',
      type: 'bootstrap',
      source: 'builtin',
    });
    expect([...(info?.links ?? [])].sort()).toEqual(['kv', 'main']);
    expect(Object.keys(config.apis)).not.toContain('bootstrap');
  });

  it('[02 §8] stop: `bootstrap` before the drivers, `main` with the drivers before kv', async () => {
    const releaseApi = held('api', 'bootstrap', 'stop');
    const releaseMain = held('driver', 'main', 'stop');
    const daemon = await started(withBootstrap(AUTO));
    daemons = [];
    const since = mark();

    const stopping = daemon.stop();
    await until(() => {
      expect(since.calls()).toContain('stop api bootstrap');
    });
    expect(since.calls()).toEqual(['stop api bootstrap']);
    releaseApi();
    await until(() => {
      expect(since.calls()).toContain('stop driver main');
    });
    expect(since.calls()).not.toContain('stop driver kv');
    releaseMain();
    await stopping;

    expect(since.calls().at(-1)).toBe('stop driver kv');
  });
});

describe('reload of the bootstrap api', () => {
  it('[02 §7.1] main.bootstrap added: spawned, configured and started', async () => {
    const daemon = await started(DYNAMIC);
    const since = mark();

    await applied(daemon, withBootstrap(AUTO));

    expect(since.spawned()).toEqual(['api bootstrap']);
    expect(since.of('api', 'bootstrap')).toEqual(['configure', 'start']);
    expect(since.args('api', 'bootstrap', 'configure')).toEqual([[DEFAULTS]]);
    expect(since.of('driver', 'main')).toEqual([]);
  });

  it.each([
    ['removed', DYNAMIC],
    ['set to `off`', withBootstrap({ enabled: 'off' })],
  ])('[02 §7.1] main.bootstrap %s: stopped', async (_what, next) => {
    const daemon = await started(withBootstrap(AUTO));
    const since = mark();

    await applied(daemon, next);

    expect(since.of('api', 'bootstrap')).toEqual(['stop']);
    expect(since.spawned()).toEqual([]);
  });

  it.each([
    ['enabled', { enabled: 'always', listen: {} }, { ...DEFAULTS, enabled: 'always' }],
    [
      'listen',
      { enabled: 'auto', listen: { port: 9000 } },
      { enabled: 'auto', listen: { host: '0.0.0.0', port: 9000 } },
    ],
  ])('[02 §7.1] a changed `%s` reloads it with the new config', async (_key, bootstrap, config) => {
    const daemon = await started(withBootstrap(AUTO));
    const since = mark();

    await applied(daemon, withBootstrap(bootstrap));

    expect(since.of('api', 'bootstrap')).toEqual(['prepareReload', 'commitReload']);
    for (const method of ['prepareReload', 'commitReload']) {
      expect(since.args('api', 'bootstrap', method)).toMatchObject([[config, expect.any(Array)]]);
    }
    expect(since.spawned()).toEqual([]);
  });

  it('[02 §7.1] an unchanged main.bootstrap is not touched', async () => {
    const daemon = await started(withBootstrap(AUTO));
    expect(spawnOf('api', 'bootstrap')).toHaveLength(1);
    const since = mark();

    await applied(daemon, withBootstrap(AUTO, { drivers: { NEW: ok('new') } }));

    expect(since.of('api', 'bootstrap')).toEqual([]);
    expect(since.spawned()).toEqual(['driver NEW']);
  });

  it('[02 §7.1] a failed `bootstrap` is replaced by the next reload', async () => {
    scripts.set('api bootstrap', (runner) => {
      runner.failAt('start');
    });
    const daemon = await started(withBootstrap(AUTO));
    scripts.clear();
    const since = mark();

    await applied(daemon, withBootstrap(AUTO));

    expect(since.spawned()).toEqual(['api bootstrap']);
    expect(since.of('api', 'bootstrap')).toEqual(['stop', 'configure', 'start']);
  });

  it('[03 §3.2] config.reload.results has `apis.bootstrap` when it is in the plan', async () => {
    const daemon = await started(DYNAMIC);
    const results = () => mainControl().snapshot().config.reload?.results;

    await applied(daemon, withBootstrap(AUTO));
    expect(results()).toEqual({ 'apis.bootstrap': 'ok' });

    await applied(daemon, withBootstrap(AUTO, { drivers: { NEW: ok('new') } }));
    expect(results()).toEqual({ 'drivers.NEW': 'ok' });

    await applied(daemon, { ...DYNAMIC, drivers: { NEW: ok('new') } });
    expect(results()).toEqual({ 'apis.bootstrap': 'ok' });
  });

  it('[02 §7.1] a bad body rejects the reload and no runner is called', async () => {
    const daemon = await started(withBootstrap(AUTO));
    const since = mark();

    await writeStatic(
      withBootstrap({ enabled: 'auto', listen: { port: 0 } }, { drivers: { NEW: ok('new') } }),
    );
    const result = await daemon.reload();

    expect(result.ok).toBe(false);
    expect(atBootstrap(result.issues)).toContainEqual(['main', 'bootstrap']);
    expect(since.calls()).toEqual([]);
    expect(since.spawned()).toEqual([]);
  });

  it('[02 §7.1] `bootstrap-needs-dynamic` rejects the reload and no runner is called', async () => {
    const daemon = await started({});
    const since = mark();

    await writeStatic({ main: { bootstrap: AUTO }, drivers: { NEW: ok('new') } });
    const result = await daemon.reload();

    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.rule)).toContain('bootstrap-needs-dynamic');
    expect(since.calls()).toEqual([]);
    expect(since.spawned()).toEqual([]);
  });

  it('[02 §7.1] a static daemon gets no `bootstrap` from a reload that sets `dynamicConfig`', async () => {
    const daemon = await started({});
    const since = mark();

    await writeStatic(withBootstrap(AUTO));
    const result = await daemon.reload();

    expect(result).toMatchObject({
      ok: true,
      issues: [{ path: ['main', 'dynamicConfig'], rule: 'restart-needed' }],
    });
    expect(since.spawned()).toEqual([]);
    expect(since.calls()).toEqual([]);
  });
});
