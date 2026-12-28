import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import type { Manifest } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import type { DaemonReload } from './daemon-reload.js';
import { startDaemon, type Daemon } from './daemon.js';
import type { RunnerFactory, RunnerFactoryOptions } from './runner-factory.js';
import { FakeRunnerFactory } from './testing/fake-runner-factory.js';
import type { FakeRunner } from './testing/fake-runner.js';
import { createGenerationFixture } from './testing/generation-fixtures.js';
import { installModules } from './testing/module-fixtures.js';

type Kind = 'driver' | 'api';
type Entry = Readonly<Record<string, unknown>>;
type Entries = Readonly<Record<string, Entry>>;
interface Config {
  readonly main?: Entry;
  readonly drivers?: Entries;
  readonly apis?: Entries;
}

const logLine = z.record(z.string(), z.unknown());

let root: string;
let builtInRoot: string;
let stateDir: string;
let configDir: string;
let stdout: string;
let fake: FakeRunnerFactory;
let manifests: Map<string, Manifest>;
let scripts: Map<string, (runner: FakeRunner) => void>;
let daemons: Daemon[];
let releases: (() => void)[];
let sinks: RunnerFactoryOptions['sinks'];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'kapsle-reload-'));
  builtInRoot = join(root, 'node_modules');
  stateDir = join(root, 'state');
  configDir = join(root, 'config');
  await mkdir(stateDir);
  await mkdir(configDir);
  await installModules(builtInRoot, ['module-host', 'module-kv-store', 'module-main', 'module-ok']);
  // the fixture `kv-store` is never equal to itself; here `kv` changes only with its entry (02 §5)
  const kvModule = join(builtInRoot, 'module-kv-store', 'dist', 'index.js');
  const source = await readFile(kvModule, 'utf8');
  await writeFile(
    kvModule,
    source.replace('() => false', '(prev, next) => prev.path === next.path'),
  );
  stdout = '';
  fake = new FakeRunnerFactory();
  manifests = new Map();
  scripts = new Map();
  daemons = [];
  releases = [];
});

afterEach(async () => {
  for (const release of releases) release();
  await Promise.all(daemons.map((daemon) => daemon.stop()));
  await rm(root, { recursive: true, force: true });
});

/** The fake, with the script of a runner applied as it is spawned. */
const factory: RunnerFactory = {
  spawn: (descriptor, kind, id, type, placement, links, manifest) => {
    const runner = fake.spawn(descriptor, kind, id, type, placement, links);
    manifests.set(`${kind} ${id}`, manifest);
    scripts.get(`${kind} ${id}`)?.(fake.runner(kind, id));
    return runner;
  },
};

// JSON is YAML
const writeStatic = (config: Config): Promise<void> =>
  writeFile(join(configDir, 'config.yaml'), JSON.stringify(config));
const writeDynamic = (config: Config): Promise<void> =>
  writeFile(join(stateDir, 'config.dynamic.yaml'), JSON.stringify({ revision: 1, ...config }));

async function started(config: Config, dynamic?: Config): Promise<Daemon> {
  await writeStatic(config);
  if (dynamic !== undefined) await writeDynamic(dynamic);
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
        write(chunk, _encoding, done) {
          stdout += String(chunk);
          done();
        },
      }),
      createRunnerFactory: (options) => {
        sinks = options.sinks;
        return factory;
      },
    },
  );
  if (!result.ok) throw new Error(`not started: ${JSON.stringify(result)}`);
  daemons.push(result.daemon);
  return result.daemon;
}

/** Writes the files and reloads. */
async function reload(daemon: Daemon, config: Config, dynamic?: Config): Promise<DaemonReload> {
  await writeStatic(config);
  if (dynamic !== undefined) await writeDynamic(dynamic);
  return daemon.reload();
}

/** A reload that has to be accepted. */
async function applied(daemon: Daemon, config: Config, dynamic?: Config): Promise<DaemonReload> {
  const result = await reload(daemon, config, dynamic);
  expect(result.ok, JSON.stringify(result.issues)).toBe(true);
  return result;
}

function stop(daemon: Daemon): Promise<void> {
  daemons = daemons.filter((other) => other !== daemon);
  return daemon.stop();
}

/** `method kind id` of every call, in order. */
const calls = (): string[] => fake.calls.map((c) => `${c.method} ${c.kind} ${c.id}`);

/** What happens from now on. */
function mark() {
  const call = fake.calls.length;
  const spawn = fake.spawned.length;
  return {
    calls: () => calls().slice(call),
    spawns: () => fake.spawned.slice(spawn),
    spawned: () =>
      fake.spawned
        .slice(spawn)
        .map(({ kind, id }) => `${kind} ${id}`)
        .sort(),
    of: (kind: Kind, id: string): string[] =>
      fake.calls
        .slice(call)
        .filter((c) => c.kind === kind && c.id === id)
        .map((c) => c.method),
    args: (kind: Kind, id: string, method: string) =>
      fake.calls
        .slice(call)
        .filter((c) => c.kind === kind && c.id === id && c.method === method)
        .map((c) => c.args),
  };
}

/** Keeps `method` of a spawned runner pending. */
function hold(
  kind: Kind,
  id: string,
  method: 'prepareReload' | 'commitReload' | 'stop',
): () => void {
  const release = fake.runner(kind, id).hold(method);
  releases.push(release);
  return release;
}

/** A crash shows in the state alone; `FakeRunner` has no script for one. */
function crash(kind: Kind, id: string): void {
  Object.defineProperty(fake.runner(kind, id), 'state', {
    get: () => 'failed',
    configurable: true,
  });
}

async function until(check: () => void): Promise<void> {
  await vi.waitFor(check, { interval: 5 });
  // what would be called too early has had many turns by now
  for (let turn = 0; turn < 20; turn += 1) await new Promise((done) => setImmediate(done));
}

const lines = () =>
  stdout
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => logLine.parse(JSON.parse(line)));
const errorLines = (): string[] =>
  lines()
    .filter((line) => line['level'] === 'error')
    .map((line) => JSON.stringify(line));

/** An entry of `module-ok`; only `marker` makes two of its configs differ (02 §10.5). */
const ok = (name: string, keys: Entry = {}): Entry => ({ type: 'module-ok', name, ...keys });

const PLC = ok('plc');
const EXT = ok('ext', { peers: ['PLC'], run: 'child_process' });
const WS = ok('ws', { drivers: ['PLC'] });
const BASE = { drivers: { PLC, EXT }, apis: { ws: WS } };
/** `BASE` with a changed PLC. */
const CHANGED = { drivers: { PLC: ok('plc', { marker: 'b' }), EXT }, apis: { ws: WS } };

const sorted = (value: unknown): string[] => z.array(z.string()).parse(value).sort();

describe('reload: the checks', () => {
  it('[02 §7.1] the files are read as they are now: added, removed and changed entries apply', async () => {
    const daemon = await started(BASE);
    const since = mark();

    const result = await reload(daemon, {
      drivers: { PLC: ok('plc', { marker: 'b' }), NEW: ok('new') },
      apis: { ws: WS },
    });

    expect(result).toEqual({ ok: true, issues: [] });
    expect(since.spawned()).toEqual(['driver NEW']);
    expect(since.of('driver', 'EXT')).toEqual(['stop']);
    expect(since.of('driver', 'PLC')).toEqual(['prepareReload', 'commitReload']);
  });

  it.each([
    ['a skeleton issue', { ...CHANGED, extra: 1 }, ['extra']],
    [
      'an unknown type',
      { drivers: { ...CHANGED.drivers, BAD: { type: 'module-gone' } } },
      ['drivers', 'BAD'],
    ],
    [
      'an invalid body',
      { drivers: { ...CHANGED.drivers, BAD: ok('bad', { port: 0 }) } },
      ['drivers', 'BAD'],
    ],
    [
      'a broken rule',
      { drivers: { ...CHANGED.drivers, BAD: ok('forbidden') } },
      ['drivers', 'BAD'],
    ],
  ])('[02 §7.1] %s rejects the reload with no runner call', async (_what, config, path) => {
    const daemon = await started(BASE);
    const since = mark();

    const result = await reload(daemon, config);

    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.path.slice(0, path.length))).toContainEqual(path);
    expect(since.calls()).toEqual([]);
    expect(since.spawns()).toEqual([]);
  });

  it('[02 §7.1] a file that does not parse rejects the reload with no runner call', async () => {
    const daemon = await started(BASE);
    const since = mark();
    await writeFile(join(configDir, 'config.yaml'), 'drivers: { PLC: {\n');

    const result = await daemon.reload();

    expect(result.ok).toBe(false);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(since.calls()).toEqual([]);
    expect(since.spawns()).toEqual([]);
  });

  it.each([
    ['an unknown link', { drivers: { PLC }, apis: { ws: ok('ws', { drivers: ['NOPE'] }) } }],
    ['a cycle', { drivers: { PLC: ok('plc', { peers: ['EXT'] }), EXT } }],
  ])('[02 §7.1] %s rejects the reload with no runner call', async (_what, config) => {
    const daemon = await started(BASE);
    const since = mark();

    const result = await reload(daemon, config);

    expect(result.ok).toBe(false);
    expect(result.issues.length).toBeGreaterThan(0);
    expect(since.calls()).toEqual([]);
    expect(since.spawns()).toEqual([]);
  });

  it('[02 §7.1] an added id that is in both files rejects the reload with no runner call', async () => {
    const config = { main: { dynamicConfig: true }, ...BASE };
    const daemon = await started(config, {});
    const since = mark();

    const result = await reload(daemon, config, { drivers: { PLC: ok('other') } });

    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.path)).toContainEqual(['drivers', 'PLC']);
    expect(since.calls()).toEqual([]);
  });

  it('[02 §7.1] a dynamic file that no longer parses rejects the reload', async () => {
    const config = { main: { dynamicConfig: true }, ...BASE };
    const daemon = await started(config, { drivers: { DYN: ok('dyn') } });
    const since = mark();
    await writeFile(join(stateDir, 'config.dynamic.yaml'), 'drivers: { DYN: {\n');

    const result = await daemon.reload();

    expect(result.ok).toBe(false);
    expect(since.calls()).toEqual([]);
  });

  it('[02 §4] removing a driver that a static entry names is rejected', async () => {
    const daemon = await started(BASE);
    const since = mark();

    const result = await reload(daemon, { drivers: { EXT: ok('ext') }, apis: { ws: WS } });

    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.path)).toContainEqual(['apis', 'ws']);
    expect(since.calls()).toEqual([]);
  });

  it('[02 §4] removing a driver that a remaining dynamic entry names is rejected', async () => {
    const config = { main: { dynamicConfig: true } };
    const apis = { mqtt: ok('mqtt', { drivers: ['DYN'] }) };
    const daemon = await started(config, { drivers: { DYN: ok('dyn') }, apis });
    const since = mark();

    const result = await reload(daemon, config, { apis });

    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.path)).toContainEqual(['apis', 'mqtt']);
    expect(since.calls()).toEqual([]);
  });

  it("[02 §4] '*' never blocks the removal of a driver", async () => {
    const apis = { all: ok('all', { drivers: ['*'] }) };
    const daemon = await started({ drivers: { PLC, OLD: ok('old') }, apis });
    const since = mark();

    await applied(daemon, { drivers: { PLC }, apis });

    expect(since.of('driver', 'OLD')).toEqual(['stop']);
  });

  it('[02 §7.1] after a rejected reload the old config stays the one compared with', async () => {
    const daemon = await started(BASE);
    const rejected = await reload(daemon, {
      drivers: { ...CHANGED.drivers, BAD: ok('forbidden') },
      apis: { ws: WS },
    });
    expect(rejected.ok).toBe(false);
    const since = mark();

    await applied(daemon, BASE);

    expect(since.calls()).toEqual([]);
    expect(since.spawns()).toEqual([]);
  });

  const DYNAMIC = { main: { dynamicConfig: true }, drivers: { PLC } };
  const LEFT_OUT = { drivers: { BAD: ok('bad', { port: 0 }) } };

  it('[02 §7.1] an unchanged left-out entry stays left out and does not reject the reload', async () => {
    const daemon = await started(DYNAMIC, LEFT_OUT);
    const since = mark();

    const result = await applied(
      daemon,
      { main: { dynamicConfig: true }, drivers: { PLC: ok('plc', { marker: 'b' }) } },
      LEFT_OUT,
    );

    expect(result.issues.map((issue) => issue.path.slice(0, 2))).toContainEqual(['drivers', 'BAD']);
    expect(since.spawns()).toEqual([]);
    expect(since.of('driver', 'PLC')).toEqual(['prepareReload', 'commitReload']);
  });

  it('[02 §7.1] a changed left-out entry that is still invalid rejects the reload', async () => {
    const daemon = await started(DYNAMIC, LEFT_OUT);
    const since = mark();

    const result = await reload(daemon, DYNAMIC, {
      drivers: { BAD: ok('forbidden', { port: 0 }) },
    });

    expect(result.ok).toBe(false);
    expect(result.issues.map((issue) => issue.path.slice(0, 2))).toContainEqual(['drivers', 'BAD']);
    expect(since.calls()).toEqual([]);
  });

  it('[02 §7] a left-out entry that is valid now is added', async () => {
    const daemon = await started(DYNAMIC, LEFT_OUT);
    const since = mark();

    const result = await applied(daemon, DYNAMIC, { drivers: { BAD: ok('bad') } });

    expect(result.issues).toEqual([]);
    expect(since.spawned()).toEqual(['driver BAD']);
    expect(since.of('driver', 'BAD')).toEqual(['configure', 'start']);
  });

  it('[02 §7.1] no staged next generation is promoted', async () => {
    const daemon = await started(BASE);
    const generations = await createGenerationFixture(stateDir);
    await generations.generation('gen-0002', { packages: [] });
    await generations.link('next', 'gen-0002');

    await applied(daemon, CHANGED);

    expect(await generations.target('next')).toBe('gen-0002');
    expect(await generations.target('current')).toBeUndefined();
  });

  it('[02 §7.1] the plugin manifest stays the one of startup', async () => {
    const daemon = await started(BASE);
    await installModules(builtInRoot, ['module-load-fails', 'module-probe']);
    const since = mark();

    const result = await reload(daemon, {
      drivers: { ...BASE.drivers, LATE: { type: 'module-probe', name: 'late', events: 'x' } },
      apis: { ws: WS },
    });

    expect(result.ok).toBe(false);
    expect(since.spawns()).toEqual([]);

    await applied(daemon, { drivers: { ...BASE.drivers, NEW: ok('new') }, apis: { ws: WS } });
    expect([...(manifests.get('driver NEW')?.plugins.get('driver')?.keys() ?? [])].sort()).toEqual([
      'kv-store',
      'main',
      'module-ok',
    ]);
  });

  it('[02 §9] two instances declaring one resource log one warn and the reload applies', async () => {
    const daemon = await started(BASE);
    const since = mark();

    await applied(daemon, {
      drivers: {
        ...BASE.drivers,
        A: ok('a', { resource: 'serial:/dev/shared' }),
        B: ok('b', { resource: 'serial:/dev/shared' }),
      },
      apis: { ws: WS },
    });

    const warned = lines().filter(
      (line) => line['level'] === 'warn' && JSON.stringify(line).includes('serial:/dev/shared'),
    );
    expect(warned).toHaveLength(1);
    expect(since.spawned()).toEqual(['driver A', 'driver B']);
  });
});

describe('reload: prepare and commit', () => {
  const STAR = ok('all', { drivers: ['*'] });

  it.each([
    ['prepareReload', 'PLC'],
    ['stop', 'OLD'],
  ] as const)(
    '[02 §7.1] while one %s is held, no commit call is made anywhere',
    async (method, id) => {
      const before = { PLC, OLD: ok('old'), EXT };
      const daemon = await started({ drivers: before, apis: { all: STAR, ws: WS } });
      const release = hold('driver', id, method);
      const since = mark();
      let done = false;

      const reloading = reload(daemon, {
        drivers: { PLC: ok('plc', { marker: 'b' }), EXT, NEW: ok('new') },
        apis: { all: STAR, ws: ok('ws', { drivers: ['PLC'], run: 'child_process' }) },
      }).then((result) => {
        done = true;
        return result;
      });
      await until(() => {
        expect(since.calls()).toContain(`${method} driver ${id}`);
        expect(since.calls()).toContain('stop api ws');
      });

      expect(since.spawns()).toEqual([]);
      expect(since.calls().filter((call) => call.startsWith('commitReload'))).toEqual([]);
      expect(since.args('api', 'all', 'relink').map((args) => args[1])).toEqual(['prepare']);
      expect(done).toBe(false);
      release();
      await expect(reloading).resolves.toMatchObject({ ok: true });
      expect(since.spawned()).toEqual(['api ws', 'driver NEW']);
      expect(since.of('driver', 'PLC')).toEqual(['prepareReload', 'commitReload']);
    },
  );

  it('[02 §7.1] reload resolves only once every commit has settled', async () => {
    const daemon = await started(BASE);
    const release = hold('driver', 'PLC', 'commitReload');
    const since = mark();
    let done = false;

    const reloading = reload(daemon, CHANGED).then(() => {
      done = true;
    });
    await until(() => {
      expect(since.calls()).toContain('commitReload driver PLC');
    });
    expect(done).toBe(false);
    release();
    await reloading;

    expect(done).toBe(true);
  });

  it('[02 §7.1] a removed instance is stopped and never spawned again', async () => {
    const daemon = await started(BASE);
    const since = mark();
    const without = { drivers: { PLC }, apis: { ws: WS } };

    await applied(daemon, without);
    await applied(daemon, without);

    expect(since.calls()).toEqual(['stop driver EXT']);
    expect(since.spawns()).toEqual([]);
  });

  it('[02 §7.1] unchanged instances get no runner call', async () => {
    const daemon = await started(BASE);
    const since = mark();

    // another body, the same `marker`: equal by the module's own `isConfigEqual`
    await applied(daemon, { drivers: { PLC: ok('renamed'), EXT }, apis: { ws: WS } });

    expect(since.calls()).toEqual([]);
    expect(since.spawns()).toEqual([]);
  });

  it('[02 §7.1] an added instance is spawned with type, run and links, configured and started', async () => {
    const daemon = await started(BASE);
    const since = mark();

    await applied(daemon, {
      drivers: { ...BASE.drivers, NEW: ok('new', { run: 'child_process', peers: ['PLC'] }) },
      apis: { ws: WS },
    });

    expect(since.spawns()).toMatchObject([
      { kind: 'driver', id: 'NEW', type: 'module-ok', placement: 'child_process' },
    ]);
    expect(sorted(since.spawns()[0]?.links)).toEqual(['PLC', 'kv']);
    expect(since.calls()).toEqual(['configure driver NEW', 'start driver NEW']);
    expect(since.args('driver', 'NEW', 'configure')).toEqual([
      [{ name: 'new', port: 502, peers: ['PLC'] }],
    ]);
  });

  it.each([
    ['run', ok('plc', { run: 'child_process' }), 'module-ok', 'child_process'],
    ['type', { type: 'kv-store', path: '/data/plc.db' }, 'kv-store', 'worker_thread'],
  ])(
    '[02 §7.1] a changed %s replaces the instance: stopped, spawned, never reloaded',
    async (_what, entry, type, placement) => {
      const daemon = await started(BASE);
      const since = mark();

      await applied(daemon, { drivers: { PLC: entry, EXT }, apis: { ws: WS } });

      expect(since.of('driver', 'PLC')).toEqual(['stop', 'configure', 'start']);
      expect(since.spawns()).toMatchObject([{ kind: 'driver', id: 'PLC', type, placement }]);
    },
  );

  it('[02 §7.1] a changed instance gets prepareReload, then commitReload, with config and links', async () => {
    const daemon = await started(BASE);
    const since = mark();

    await applied(daemon, CHANGED);

    expect(since.calls()).toEqual(['prepareReload driver PLC', 'commitReload driver PLC']);
    for (const method of ['prepareReload', 'commitReload']) {
      expect(since.args('driver', 'PLC', method)).toEqual([
        [{ name: 'plc', port: 502, marker: 'b' }, ['kv']],
      ]);
    }
    expect(since.spawns()).toEqual([]);
  });

  it('[02 §10.7] a changed api with changed drivers: gets the new links in both calls', async () => {
    const daemon = await started(BASE);
    const since = mark();

    await applied(daemon, {
      drivers: BASE.drivers,
      apis: { ws: ok('ws', { marker: 'b', drivers: ['EXT'] }) },
    });

    expect(since.of('api', 'ws')).toEqual(['prepareReload', 'commitReload']);
    for (const method of ['prepareReload', 'commitReload']) {
      expect(sorted(since.args('api', 'ws', method)[0]?.[1])).toEqual(['EXT', 'kv']);
    }
  });

  it.each([
    ['start', 'unchanged', PLC],
    ['configure', 'changed', ok('plc', { marker: 'b' })],
  ] as const)(
    '[02 §10.7] an instance failed at %s with its entry %s is replaced',
    async (method, _how, entry) => {
      scripts.set('driver PLC', (runner) => {
        runner.failAt(method);
      });
      const daemon = await started(BASE);
      scripts.clear();
      const since = mark();

      await applied(daemon, { drivers: { PLC: entry, EXT }, apis: { ws: WS } });

      expect(since.of('driver', 'PLC')).toEqual(['stop', 'configure', 'start']);
      expect(since.spawned()).toEqual(['driver PLC']);
      expect(since.calls()).toHaveLength(3);
    },
  );

  it('[02 §10.7] a crashed instance is replaced by the next reload', async () => {
    const daemon = await started(BASE);
    crash('driver', 'PLC');
    const since = mark();

    await applied(daemon, BASE);

    expect(since.of('driver', 'PLC')).toEqual(['stop', 'configure', 'start']);
    expect(since.spawned()).toEqual(['driver PLC']);
  });

  it('[02 §10.7] a failed instance whose entry is gone is only stopped', async () => {
    const daemon = await started(BASE);
    crash('driver', 'EXT');
    const since = mark();

    await applied(daemon, { drivers: { PLC }, apis: { ws: WS } });

    expect(since.calls()).toEqual(['stop driver EXT']);
    expect(since.spawns()).toEqual([]);
  });

  it('[02 §7.1] a links-only instance gets relink prepare then commit, no reload calls', async () => {
    const daemon = await started({ drivers: { PLC }, apis: { all: STAR } });
    const since = mark();

    await applied(daemon, { drivers: { PLC, NEW: ok('new') }, apis: { all: STAR } });

    expect(since.of('api', 'all')).toEqual(['relink', 'relink']);
    const args = since.args('api', 'all', 'relink');
    expect(args.map(([, phase]) => phase)).toEqual(['prepare', 'commit']);
    for (const [links] of args) expect(sorted(links)).toEqual(['NEW', 'PLC', 'kv']);
    expect(since.of('driver', 'PLC')).toEqual([]);
  });

  it('[02 §7.1] a spawn that throws in commit is logged; the siblings commit', async () => {
    const daemon = await started(BASE);
    scripts.set('driver NEW', () => {
      throw new Error('NEW cannot spawn');
    });
    const drivers = { ...CHANGED.drivers, NEW: ok('new'), MORE: ok('more') };
    const config = { drivers, apis: { ws: WS } };
    const first = mark();

    await applied(daemon, config);

    expect(first.of('driver', 'MORE')).toEqual(['configure', 'start']);
    expect(first.of('driver', 'PLC')).toEqual(['prepareReload', 'commitReload']);
    expect(errorLines()).toContainEqual(expect.stringContaining('NEW cannot spawn'));

    // it did not come up, so the next reload retries it (02 §10.7)
    scripts.clear();
    const second = mark();
    await applied(daemon, config);
    expect(second.spawned()).toEqual(['driver NEW']);
    expect(second.calls()).toEqual(['configure driver NEW', 'start driver NEW']);
  });

  it('[02 §7.1] the new config is current even when a commit failed', async () => {
    const daemon = await started(BASE);
    scripts.set('driver NEW', (runner) => {
      runner.failAt('start');
    });
    const config = { drivers: { ...CHANGED.drivers, NEW: ok('new') }, apis: { ws: WS } };
    await applied(daemon, config);
    scripts.clear();
    const since = mark();

    await applied(daemon, config);

    // only the failed one moves
    expect(since.of('driver', 'NEW')).toEqual(['stop', 'configure', 'start']);
    expect(since.calls()).toHaveLength(3);
  });

  it.each([
    ['[02 §7.1]', 'start'],
    ['[02 §7]', 'configure'],
  ] as const)(
    '%s a rejected %s() in commit is logged, the siblings commit and the reload is not rejected',
    async (_section, method) => {
      const daemon = await started(BASE);
      scripts.set('driver NEW', (runner) => {
        runner.failAt(method, new Error(`NEW cannot ${method}`));
      });
      const since = mark();

      const result = await reload(daemon, {
        drivers: { ...CHANGED.drivers, NEW: ok('new'), MORE: ok('more') },
        apis: { ws: WS },
      });

      expect(result.ok).toBe(true);
      expect(since.of('driver', 'MORE')).toEqual(['configure', 'start']);
      expect(since.of('driver', 'PLC')).toEqual(['prepareReload', 'commitReload']);
      expect(errorLines()).toContainEqual(expect.stringContaining('NEW'));
    },
  );

  it.each(['prepareReload', 'commitReload'] as const)(
    '[02 §8] a rejected %s fails that instance alone; the next reload replaces it',
    async (method) => {
      const daemon = await started(BASE);
      fake.runner('driver', 'PLC').failAt(method);
      const config = {
        drivers: { ...CHANGED.drivers, EXT: ok('ext', { ...EXT, marker: 'b' }) },
        apis: { ws: WS },
      };
      const first = mark();

      await applied(daemon, config);

      expect(first.of('driver', 'EXT')).toEqual(['prepareReload', 'commitReload']);
      expect(errorLines()).toContainEqual(expect.stringContaining('PLC'));
      const second = mark();
      await applied(daemon, config);
      expect(second.of('driver', 'PLC')).toEqual(['stop', 'configure', 'start']);
      expect(second.calls()).toHaveLength(3);
    },
  );

  it.each([
    ['reloads', 'worker_thread', ['prepareReload', 'commitReload']],
    ['is replaced', 'child_process', ['stop', 'configure', 'start']],
  ])(
    '[02 §5] a kv entry changed, then removed (%s): no other instance moves',
    async (_what, run, onRemoval) => {
      const daemon = await started({
        ...BASE,
        drivers: { ...BASE.drivers, kv: { type: 'kv-store', run, path: '/data/a.db' } },
      });
      const changed = mark();
      await applied(daemon, {
        ...BASE,
        drivers: { ...BASE.drivers, kv: { type: 'kv-store', run, path: '/data/b.db' } },
      });
      expect(changed.calls()).toEqual(['prepareReload driver kv', 'commitReload driver kv']);
      const removed = mark();

      await applied(daemon, BASE);

      expect(removed.of('driver', 'kv')).toEqual(onRemoval);
      expect(removed.calls()).toHaveLength(onRemoval.length);
    },
  );

  it('[02 §8] stop after a reload stops the new instances: apis, then drivers, kv last', async () => {
    const daemon = await started(BASE);
    await applied(daemon, {
      drivers: { ...BASE.drivers, NEW: ok('new') },
      apis: { ws: ok('ws', { drivers: ['PLC'], run: 'child_process' }), more: ok('more') },
    });
    const release = hold('api', 'more', 'stop');
    const since = mark();

    const stopping = stop(daemon);
    await until(() => {
      expect(since.calls()).toContain('stop api more');
    });
    expect(since.calls().filter((call) => call.startsWith('stop driver'))).toEqual([]);
    release();
    await stopping;

    expect(since.calls().slice(0, 2).sort()).toEqual(['stop api more', 'stop api ws']);
    expect(since.calls().slice(2, -1).sort()).toEqual([
      'stop driver EXT',
      'stop driver NEW',
      'stop driver PLC',
      'stop driver main',
    ]);
    expect(since.calls().at(-1)).toBe('stop driver kv');
  });
});

describe('reload: a serial line decides the placement', () => {
  const serial = 'serial:/dev/ttyUSB0';
  const tcp = 'tcp:10.0.0.5:502';
  /** `BASE` with PLC as given; its `marker` never changes, so only the placement can move it. */
  const withPlc = (keys: Entry) => ({ drivers: { PLC: ok('plc', keys), EXT }, apis: { ws: WS } });

  it('[02 §9] the daemon spawns an entry with no `run` and a `serial:` resource in `child_process`', async () => {
    await started(withPlc({ resource: serial }));

    expect(fake.spawned.filter(({ id }) => id === 'PLC')).toMatchObject([
      { placement: 'child_process' },
    ]);
  });

  it.each([
    ['tcp:', 'serial:', tcp, serial, 'child_process'],
    ['serial:', 'tcp:', serial, tcp, 'worker_thread'],
  ])(
    '[02 §10.5] no `run`, resource `%s` to `%s`: replaced',
    async (_from, _to, before, after, placement) => {
      const daemon = await started(withPlc({ resource: before }));
      const since = mark();

      await applied(daemon, withPlc({ resource: after }));

      expect(since.of('driver', 'PLC')).toEqual(['stop', 'configure', 'start']);
      expect(since.spawns()).toMatchObject([{ kind: 'driver', id: 'PLC', placement }]);
    },
  );

  it.each([
    ['added', {}, { run: 'child_process' }],
    ['removed', { run: 'child_process' }, {}],
  ])(
    '[02 §10.5] a `serial:` entry with `run: child_process` %s is not replaced',
    async (_how, before, after) => {
      const daemon = await started(withPlc({ resource: serial, ...before }));
      const since = mark();

      await applied(daemon, withPlc({ resource: serial, ...after }));

      expect(since.calls()).toEqual([]);
      expect(since.spawns()).toEqual([]);
    },
  );

  it('[02 §10.7] `run: worker_thread` with a `serial:` resource rejects the reload with no runner call', async () => {
    const daemon = await started(BASE);
    const since = mark();

    const result = await reload(daemon, withPlc({ resource: serial, run: 'worker_thread' }));

    expect(result.ok).toBe(false);
    expect(result.issues).toMatchObject([
      { path: ['drivers', 'PLC', 'run'], rule: 'serial-needs-process' },
    ]);
    expect(since.calls()).toEqual([]);
    expect(since.spawns()).toEqual([]);
  });
});

describe('reload: main', () => {
  const logged = async (daemon: Daemon, file: string): Promise<string> => {
    sinks.log.debug('a debug line after the reload');
    await stop(daemon);
    return readFile(file, 'utf8');
  };

  it('[02 §7.1] main.logging applies at once', async () => {
    const file = join(root, 'kapsle.log');
    const daemon = await started(BASE);

    await applied(daemon, { main: { logging: { level: 'debug', file } }, ...BASE });

    await expect(logged(daemon, file)).resolves.toContain('a debug line after the reload');
  });

  it('[02 §7.1] a removed main.logging goes back to the defaults at once', async () => {
    const file = join(root, 'kapsle.log');
    const daemon = await started({ main: { logging: { level: 'debug', file } }, ...BASE });

    await applied(daemon, BASE);

    await expect(logged(daemon, file)).resolves.not.toContain('a debug line after the reload');
    expect(stdout).not.toContain('a debug line after the reload');
  });

  it('[02 §7.1] a rejected reload leaves main.logging as it was', async () => {
    const file = join(root, 'kapsle.log');
    const daemon = await started(BASE);

    const result = await reload(daemon, {
      main: { logging: { level: 'debug', file } },
      drivers: { BAD: ok('forbidden') },
    });

    expect(result.ok).toBe(false);
    await expect(logged(daemon, file)).rejects.toThrow('ENOENT');
    expect(stdout).not.toContain('a debug line after the reload');
  });

  it.each([
    ['keepRevisions', { keepRevisions: 3 }],
    ['plugins.registry', { plugins: { registry: 'https://registry.example.invalid' } }],
    ['plugins.locked and packages', { plugins: { locked: true, packages: { extra: '1.0.0' } } }],
  ])('[02 §7.1] a changed %s is accepted and no instance moves', async (_key, main) => {
    const daemon = await started(BASE);
    const since = mark();

    const result = await reload(daemon, { main, ...BASE });

    expect(result).toEqual({ ok: true, issues: [] });
    expect(since.calls()).toEqual([]);
    expect(since.spawns()).toEqual([]);
  });

  const restartNeeded: unknown = expect.objectContaining({
    path: ['main', 'dynamicConfig'],
    code: 'rule',
    rule: 'restart-needed',
  });
  const DYN = { drivers: { DYN: ok('dyn') } };

  it.each([false, true])(
    '[02 §10.7] dynamicConfig changed from %s: nothing moves, the issue restart-needed',
    async (atStart) => {
      const daemon = await started({ main: { dynamicConfig: atStart }, ...BASE }, DYN);
      const since = mark();

      const result = await reload(daemon, { main: { dynamicConfig: !atStart }, ...BASE });

      expect(result).toEqual({ ok: true, issues: [restartNeeded] });
      expect(since.calls()).toEqual([]);
      expect(since.spawns()).toEqual([]);
    },
  );

  it('[02 §7.1] restart-needed stays on later reloads and goes when the value is set back', async () => {
    const daemon = await started(BASE);
    const changed = { main: { dynamicConfig: true }, ...BASE };
    await applied(daemon, changed);

    expect((await applied(daemon, changed)).issues).toEqual([restartNeeded]);
    expect((await applied(daemon, BASE)).issues).toEqual([]);
  });
});

describe('reload: private links of an api', () => {
  const DRIVERS = { PLC, EXT, OTHER: ok('other') };
  const ws = (drivers: readonly string[], peers: readonly string[], keys: Entry = {}): Entry =>
    ok('ws', { drivers, peers, ...keys });
  const config = (api: Entry, more: Entries = {}): Config => ({
    drivers: { ...DRIVERS, ...more },
    apis: { ws: api },
  });
  /** The list of each `setPrivateLinks` to the api `id`, sorted. */
  const lists = (since: ReturnType<typeof mark>, id = 'ws'): string[][] =>
    since.args('api', id, 'setPrivateLinks').map((args) => sorted(args[0]));

  it('[02 §10.7] drivers: gains a nested-linked driver: setPrivateLinks before any prepare, and nothing else', async () => {
    const daemon = await started(config(ws(['PLC'], ['EXT', 'OTHER'])));
    const since = mark();

    await applied(daemon, {
      drivers: { ...DRIVERS, PLC: ok('plc', { marker: 'b' }) },
      apis: { ws: ws(['PLC', 'EXT'], ['EXT', 'OTHER']) },
    });

    expect(since.calls()[0]).toBe('setPrivateLinks api ws');
    expect(since.of('api', 'ws')).toEqual(['setPrivateLinks']);
    expect(lists(since)).toEqual([['OTHER']]);
  });

  it('[02 §10.7] a changed api gets its new private links before prepareReload', async () => {
    const daemon = await started(config(ws(['PLC'], ['EXT'])));
    const since = mark();

    await applied(daemon, config(ws(['PLC', 'EXT'], ['EXT'], { marker: 'b' })));

    expect(since.of('api', 'ws')).toEqual(['setPrivateLinks', 'prepareReload', 'commitReload']);
    expect(lists(since)).toEqual([[]]);
  });

  it('[02 §8] drivers: drops one: the whole new list is sent', async () => {
    const daemon = await started(config(ws(['PLC', 'EXT'], ['EXT', 'OTHER'])));
    const since = mark();

    await applied(daemon, config(ws(['PLC'], ['EXT', 'OTHER'])));

    expect(since.of('api', 'ws')).toEqual(['setPrivateLinks']);
    expect(lists(since)).toEqual([['EXT', 'OTHER']]);
  });

  it('[02 §8] the new list is sent also when empty', async () => {
    const daemon = await started(config(ws(['PLC'], ['EXT'])));
    const since = mark();

    await applied(daemon, config(ws(['PLC', 'EXT'], ['EXT'])));

    expect(since.of('api', 'ws')).toEqual(['setPrivateLinks']);
    expect(lists(since)).toEqual([[]]);
  });

  it('[02 §10.7] an added or replaced api with a private link gets the list before configure', async () => {
    const daemon = await started(config(ws(['PLC'], ['EXT'])));
    const since = mark();

    await applied(daemon, {
      drivers: DRIVERS,
      apis: {
        ws: ws(['PLC'], ['EXT'], { run: 'child_process' }),
        more: ok('more', { drivers: ['PLC'], peers: ['EXT'] }),
      },
    });

    expect(since.of('api', 'more')).toEqual(['setPrivateLinks', 'configure', 'start']);
    expect(lists(since, 'more')).toEqual([['EXT']]);
    // what comes after the stop of the old runner is the new one's
    const replaced = since.of('api', 'ws');
    expect(replaced.slice(replaced.indexOf('stop'))).toEqual([
      'stop',
      'setPrivateLinks',
      'configure',
      'start',
    ]);
    expect(lists(since).at(-1)).toEqual(['EXT']);
  });

  it('[02 §10.7] no driver gets setPrivateLinks at a reload', async () => {
    const daemon = await started(config(ws(['PLC'], ['EXT'])));
    const since = mark();

    await applied(
      daemon,
      config(ws(['PLC'], ['EXT', 'OTHER']), { NEW: ok('new', { peers: ['PLC'] }) }),
    );

    const got = since.calls().filter((call) => call.startsWith('setPrivateLinks'));
    expect(got).toEqual(['setPrivateLinks api ws']);
    expect(lists(since)).toEqual([['EXT', 'OTHER']]);
  });
});

describe("reload: the daemon's log file", () => {
  const fileA = () => join(root, 'a.log');
  const fileB = () => join(root, 'b.log');
  const logging = (file?: string, level = 'info'): Entry => ({
    logging: { level, ...(file === undefined ? {} : { file }) },
  });
  const RUNNERS = [
    ['api', 'ws'],
    ['driver', 'EXT'],
    ['driver', 'PLC'],
    ['driver', 'kv'],
    ['driver', 'main'],
  ] as const;
  const EVERY_RUNNER = RUNNERS.map(([kind, id]) => `setDaemonLogFile ${kind} ${id}`);

  it('[05 §13] a reload of only main.logging.file calls no prepareReload or reload', async () => {
    const daemon = await started({ main: logging(fileA()), ...BASE });
    const since = mark();

    await applied(daemon, { main: logging(fileB()), ...BASE });

    expect(since.calls().sort()).toEqual(EVERY_RUNNER);
    expect(since.spawns()).toEqual([]);
  });

  it.each(['added', 'changed', 'removed'] as const)(
    '[02 §10.7] main.logging.file %s: every runner gets it before any prepare, unchanged ones only that',
    async (how) => {
      const before = how === 'added' ? undefined : fileA();
      const after = how === 'removed' ? undefined : fileB();
      const daemon = await started({ main: logging(before), ...BASE });
      const since = mark();

      await applied(daemon, { main: logging(after), ...CHANGED });

      expect(since.calls().slice(0, RUNNERS.length).sort()).toEqual(EVERY_RUNNER);
      for (const [kind, id] of RUNNERS) {
        expect(since.args(kind, id, 'setDaemonLogFile')).toEqual([
          after === undefined ? [] : [after],
        ]);
        expect(since.of(kind, id)).toEqual(
          id === 'PLC'
            ? ['setDaemonLogFile', 'prepareReload', 'commitReload']
            : ['setDaemonLogFile'],
        );
      }
    },
  );

  it('[02 §10.7] main.logging.file not changed: no running instance gets it', async () => {
    const daemon = await started({ main: logging(fileA()), ...BASE });
    const since = mark();

    await applied(daemon, { main: logging(fileA(), 'debug'), ...CHANGED });

    expect(since.calls()).toEqual(['prepareReload driver PLC', 'commitReload driver PLC']);
  });

  it.each(['unchanged', 'changed'] as const)(
    '[02 §10.7] an added or replaced instance gets the set path before configure, path %s',
    async (how) => {
      const file = () => (how === 'changed' ? fileB() : fileA());
      const daemon = await started({ main: logging(fileA()), ...BASE });
      const since = mark();

      await applied(daemon, {
        main: logging(file()),
        drivers: { ...BASE.drivers, PLC: ok('plc', { run: 'child_process' }), NEW: ok('new') },
        apis: BASE.apis,
      });

      expect(since.of('driver', 'NEW')).toEqual(['setDaemonLogFile', 'configure', 'start']);
      expect(since.args('driver', 'NEW', 'setDaemonLogFile')).toEqual([[file()]]);
      // what comes after the stop of the old runner is the new one's
      const replaced = since.of('driver', 'PLC');
      expect(replaced.slice(replaced.indexOf('stop'))).toEqual([
        'stop',
        'setDaemonLogFile',
        'configure',
        'start',
      ]);
      expect(since.args('driver', 'PLC', 'setDaemonLogFile').at(-1)).toEqual([file()]);
    },
  );
});
