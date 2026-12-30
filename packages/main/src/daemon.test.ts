import { chmod, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import type { Manifest, Value } from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { startDaemon, type Daemon, type DaemonStart } from './daemon.js';
import type { RunnerFactory, RunnerFactoryOptions } from './runner-factory.js';
import { FakeRunnerFactory } from './testing/fake-runner-factory.js';
import type { FakeRunner } from './testing/fake-runner.js';
import { createGenerationFixture } from './testing/generation-fixtures.js';
import { installModules } from './testing/module-fixtures.js';

type Kind = 'driver' | 'api';
type Script = (runner: FakeRunner) => void;
type Line = Readonly<Record<string, unknown>>;

const MODULES = ['module-host', 'module-kv-store', 'module-main', 'module-ok'];
const logLine = z.record(z.string(), z.unknown());

let root: string;
let builtInRoot: string;
let stateDir: string;
let configDir: string;
let runtimeDir: string;
let stdout: string;
let fake: FakeRunnerFactory;
let manifests: Map<string, Manifest>;
let scripts: Map<string, Script>;
let daemons: Daemon[];
let releases: (() => void)[];
let sinks: RunnerFactoryOptions['sinks'];
let factoryStateDir: string | undefined;
let factoryConfigDir: string | undefined;

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'kapsle-daemon-'));
  builtInRoot = join(root, 'node_modules');
  stateDir = join(root, 'state');
  configDir = join(root, 'config');
  runtimeDir = join(root, 'run');
  await mkdir(stateDir);
  await mkdir(configDir);
  await installModules(builtInRoot, MODULES);
  stdout = '';
  fake = new FakeRunnerFactory();
  manifests = new Map();
  scripts = new Map();
  daemons = [];
  releases = [];
  factoryStateDir = undefined;
  factoryConfigDir = undefined;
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

function script(kind: Kind, id: string, run: Script): void {
  scripts.set(`${kind} ${id}`, run);
}

/** Keeps `method` of one runner pending; the returned function lets it go. */
function held(kind: Kind, id: string, method: 'configure' | 'stop'): () => void {
  let release: (() => void) | undefined;
  script(kind, id, (runner) => {
    release = runner.hold(method);
  });
  const letGo = (): void => release?.();
  releases.push(letGo);
  return letGo;
}

const writeStatic = (text: string): Promise<void> =>
  writeFile(join(configDir, 'config.yaml'), text);
const writeDynamic = (text: string): Promise<void> =>
  writeFile(join(stateDir, 'config.dynamic.yaml'), text);

async function start(staticDefault?: Value): Promise<DaemonStart> {
  const result = await startDaemon(
    {
      ...(staticDefault === undefined ? {} : { staticDefault }),
      builtInRoot,
      stateDir,
      configDir,
      kapsleVersion: '1.4.0',
      runtime: { mode: 'user', override: runtimeDir },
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
        factoryStateDir = options.stateDir;
        factoryConfigDir = options.configDir;
        return factory;
      },
    },
  );
  if (result.ok) daemons.push(result.daemon);
  return result;
}

async function started(): Promise<Daemon> {
  const result = await start();
  if (!result.ok) throw new Error(`not started: ${JSON.stringify(result)}`);
  return result.daemon;
}

/** Stops a daemon that the clean-up after the test is then not to stop again. */
function stop(daemon: Daemon): Promise<void> {
  daemons = daemons.filter((other) => other !== daemon);
  return daemon.stop();
}

const parseLines = (text: string): Line[] =>
  text
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => logLine.parse(JSON.parse(line)));

const errors = (): Line[] =>
  parseLines(stdout).filter((line) => line['level'] === 'error' || line['level'] === 'fatal');

/** `kind id` of every spawn, sorted. */
const spawned = (): string[] => fake.spawned.map(({ kind, id }) => `${kind} ${id}`).sort();

/** `method kind id` of every call, in order. */
const calls = (): string[] => fake.calls.map((c) => `${c.method} ${c.kind} ${c.id}`);

const callsOf = (kind: Kind, id: string): string[] =>
  fake.runner(kind, id).calls.map((call) => call.method);

const linksOf = (kind: Kind, id: string): readonly string[] | undefined =>
  fake.spawned.find((spawn) => spawn.kind === kind && spawn.id === id)?.links;

const TWO_AND_AN_API = `
drivers:
  PLC: { type: module-ok, name: plc }
  EXT: { type: module-ok, name: ext, peers: [PLC], run: child_process }
apis:
  ws: { type: module-ok, name: ws, drivers: [PLC] }
`;
const ALL = ['api ws', 'driver EXT', 'driver PLC', 'driver kv', 'driver main'];

/** Lets a started start run as far as it can while a call is held. */
async function until(check: () => void): Promise<void> {
  await vi.waitFor(check, { interval: 5 });
  // what would be called too early has had many turns by now
  for (let turn = 0; turn < 20; turn += 1) await new Promise((done) => setImmediate(done));
}

describe('logging during startup', () => {
  it('[07 §3.3.1] a static file that does not parse is logged to stdout at level info, without a file sink', async () => {
    const file = join(root, 'kapsle.log');
    await writeStatic(`main: { logging: { level: debug, file: ${file} } }\ndrivers: { PLC: {\n`);

    const result = await start();

    expect(result).toMatchObject({ ok: false, kind: 'config' });
    expect(errors().length).toBeGreaterThan(0);
    await expect(readFile(file, 'utf8')).rejects.toThrow('ENOENT');
  });

  it('[07 §3.3.1] main.logging file and level apply after steps 2–4; a step 5 error is in the file', async () => {
    const file = join(root, 'kapsle.log');
    await writeStatic(`
main: { logging: { level: debug, file: ${file} } }
apis:
  ws: { type: module-ok, name: ws, drivers: [NOPE] }
`);

    const result = await start();

    expect(result).toMatchObject({ ok: false, kind: 'config' });
    const written = await readFile(file, 'utf8');
    expect(written).toContain('NOPE');
    expect(
      parseLines(written).some((line) => line['level'] === 'error' || line['level'] === 'fatal'),
    ).toBe(true);
  });

  it('[07 §3.3.1] a log file that cannot be opened is an error on stdout and the daemon starts', async () => {
    const file = join(root, 'missing', 'kapsle.log');
    await writeStatic(`main: { logging: { file: ${file} } }\n`);

    await started();

    expect(errors().length).toBeGreaterThan(0);
    expect(callsOf('driver', 'kv')).toEqual(['configure', 'start']);
  });
});

describe('steps 1 to 5', () => {
  it('[05 §13] the runner factory gets the state directory the daemon was started with', async () => {
    await writeStatic('drivers: {}\n');

    await started();

    expect(factoryStateDir).toBe(stateDir);
  });

  it('[05 §13] the runner factory gets the config directory the daemon was started with', async () => {
    await writeStatic('drivers: {}\n');

    await started();

    expect(factoryConfigDir).toBe(configDir);
  });

  it('[02 §7] a staged next generation is current before assembly, and its types resolve', async () => {
    const generations = await createGenerationFixture(stateDir);
    await generations.generation('gen-0002', {
      packages: [{ name: 'module-next', version: '1.0.0', integrity: 'sha512-next' }],
    });
    const pkg = join(generations.pluginsDir, 'gen-0002', 'node_modules', 'module-next');
    await mkdir(join(pkg, 'dist'), { recursive: true });
    await writeFile(
      join(pkg, 'package.json'),
      JSON.stringify({
        name: 'module-next',
        version: '1.0.0',
        type: 'module',
        kapsle: {
          manifest: 2,
          namespaces: ['next'],
          requires: { kapsle: '>=1.4 <1.5' },
          contributes: [{ kind: 'driver', id: 'next.one', path: './dist/index.js' }],
        },
      }),
    );
    await writeFile(
      join(pkg, 'dist', 'index.js'),
      await readFile(join(builtInRoot, 'module-kv-store', 'dist', 'index.js'), 'utf8'),
    );
    await generations.link('next', 'gen-0002');
    await writeStatic('drivers: { NEW: { type: next.one } }\n');

    await started();

    expect(await generations.target('current')).toBe('gen-0002');
    expect(await generations.target('next')).toBeUndefined();
    expect(spawned()).toEqual(['driver NEW', 'driver kv', 'driver main']);
  });

  it.each([
    ['a file that does not parse', 'drivers: { PLC: {\n', []],
    ['a skeleton issue', 'extra: 1\n', ['extra']],
    ['an unknown type', 'drivers: { PLC: { type: module-gone } }\n', ['drivers', 'PLC']],
    [
      'an invalid body',
      'drivers: { PLC: { type: module-ok, name: a, port: 0 } }\n',
      ['drivers', 'PLC'],
    ],
    [
      'a broken rule',
      'drivers: { PLC: { type: module-ok, name: forbidden } }\n',
      ['drivers', 'PLC'],
    ],
    [
      'an unknown link',
      'apis: { ws: { type: module-ok, name: a, drivers: [NOPE] } }\n',
      ['apis', 'ws'],
    ],
    [
      'a cycle',
      'drivers:\n  A: { type: module-ok, name: a, peers: [B] }\n  B: { type: module-ok, name: b, peers: [A] }\n',
      ['drivers'],
    ],
  ])(
    '[02 §7] %s in the static file fails the start, is logged, and nothing is spawned',
    async (_what, text, path) => {
      await writeStatic(text);

      const result = await start();

      expect(result).toMatchObject({ ok: false, kind: 'config' });
      if (result.ok || result.kind !== 'config') return;
      expect(result.issues.length).toBeGreaterThan(0);
      if (path.length > 0) {
        expect(result.issues.map((issue) => issue.path.slice(0, path.length))).toContainEqual(path);
      }
      expect(errors().length).toBeGreaterThan(0);
      expect(fake.spawned).toEqual([]);
    },
  );

  it.each(['module-gone', 'module-load-fails', 'module-bad-shape'])(
    '[02 §10.3] a static entry of type %s is fatal at startup',
    async (type) => {
      await installModules(builtInRoot, ['module-load-fails', 'module-bad-shape']);
      await writeStatic(`drivers: { BAD: { type: ${type} } }\n`);

      const result = await start();

      expect(result).toMatchObject({ ok: false, kind: 'config' });
      expect(fake.spawned).toEqual([]);
    },
  );

  it.each(['module-gone', 'module-load-fails', 'module-bad-shape'])(
    '[02 §10.3] a dynamic entry of type %s is left out',
    async (type) => {
      await installModules(builtInRoot, ['module-load-fails', 'module-bad-shape']);
      await writeStatic('main: { dynamicConfig: true }\n');
      await writeDynamic(`revision: 1\ndrivers: { BAD: { type: ${type} } }\n`);

      await started();

      expect(spawned()).toEqual(['driver kv', 'driver main']);
    },
  );
});

describe('the dynamic file', () => {
  const STATIC = `
main: { dynamicConfig: true }
drivers:
  PLC: { type: module-ok, name: plc }
`;

  it('[02 §10.4] dynamic-unparsable: the static instances start and no dynamic one is spawned', async () => {
    await writeStatic(STATIC);
    await writeDynamic('revision: 3\ndrivers:\n  EXT: { type: module-ok\n');

    await started();

    expect(spawned()).toEqual(['driver PLC', 'driver kv', 'driver main']);
    expect(callsOf('driver', 'PLC')).toEqual(['configure', 'start']);
  });

  it('[02 §10.4] dynamic-entry-invalid: only that entry is not spawned', async () => {
    await writeStatic(STATIC);
    await writeDynamic(`
revision: 1
drivers:
  BAD: { type: module-ok, name: bad, port: 0 }
  EXT: { type: module-ok, name: ext }
apis:
  extra: { type: module-ok, name: extra, drivers: [EXT] }
`);

    await started();

    expect(spawned()).toEqual([
      'api extra',
      'driver EXT',
      'driver PLC',
      'driver kv',
      'driver main',
    ]);
  });

  it('[02 §10.4] dynamic-id-collision: the static entry is spawned once', async () => {
    await writeStatic(STATIC);
    await writeDynamic('revision: 1\ndrivers: { PLC: { type: module-ok, name: other } }\n');

    await started();

    expect(spawned()).toEqual(['driver PLC', 'driver kv', 'driver main']);
    expect(fake.runner('driver', 'PLC').calls[0]?.args[0]).toMatchObject({ name: 'plc' });
  });

  it('[02 §10.4] dynamic-link-to-left-out: the linking entry starts and keeps the link', async () => {
    await writeStatic(STATIC);
    await writeDynamic(`
revision: 1
drivers:
  GONE: { type: module-gone }
  HOME: { type: module-ok, name: home, peers: [GONE] }
apis:
  mqtt: { type: module-ok, name: mqtt, drivers: [GONE] }
`);

    await started();

    expect(spawned()).toEqual([
      'api mqtt',
      'driver HOME',
      'driver PLC',
      'driver kv',
      'driver main',
    ]);
    expect(linksOf('driver', 'HOME')).toContain('GONE');
    expect(linksOf('api', 'mqtt')).toContain('GONE');
    expect(callsOf('driver', 'HOME')).toEqual(['configure', 'start']);
  });

  it('[02 §10.4] dynamic-kv: kv starts from the defaults', async () => {
    await writeStatic(STATIC);
    await writeDynamic('revision: 2\ndrivers: { kv: { type: kv-store, path: /data/other.db } }\n');

    await started();

    expect(fake.runner('driver', 'kv').calls[0]?.args[0]).toEqual({});
  });

  it('[02 §10.4] dynamic-kv: kv starts from the static entry', async () => {
    await writeStatic(`${STATIC}  kv: { type: kv-store, path: /data/static.db }\n`);
    await writeDynamic('revision: 2\ndrivers: { kv: { type: kv-store, path: /data/other.db } }\n');

    await started();

    expect(fake.runner('driver', 'kv').calls[0]?.args[0]).toEqual({ path: '/data/static.db' });
  });
});

describe('spawn, configure, start', () => {
  it('[02 §7] spawn gets kind, id, type, run, the resolved links and the whole manifest', async () => {
    await writeStatic(TWO_AND_AN_API);

    await started();

    const byName = new Map(fake.spawned.map((s) => [`${s.kind} ${s.id}`, s]));
    expect(spawned()).toEqual(ALL);
    expect(byName.get('driver PLC')).toMatchObject({
      type: 'module-ok',
      placement: 'worker_thread',
      links: ['kv'],
    });
    expect(byName.get('driver EXT')).toMatchObject({
      type: 'module-ok',
      placement: 'child_process',
      links: ['PLC', 'kv'],
    });
    expect(byName.get('api ws')).toMatchObject({ type: 'module-ok', links: ['PLC', 'kv'] });
    expect(byName.get('driver kv')).toMatchObject({ type: 'kv-store', links: [] });
    for (const name of ALL) {
      const manifest = manifests.get(name);
      expect([...(manifest?.plugins.get('driver')?.keys() ?? [])].sort()).toEqual([
        'kv-store',
        'main',
        'module-ok',
      ]);
      expect([...(manifest?.plugins.get('api')?.keys() ?? [])]).toEqual(['module-ok']);
    }
  });

  it('[02 §7] configure gets the decoded config of each instance', async () => {
    await writeStatic(TWO_AND_AN_API);

    await started();

    const config = (kind: Kind, id: string): Value | undefined =>
      fake.runner(kind, id).calls[0]?.args[0];
    // only the decoded config has the default port
    expect(config('driver', 'PLC')).toEqual({ name: 'plc', port: 502 });
    expect(config('driver', 'EXT')).toEqual({ name: 'ext', port: 502, peers: ['PLC'] });
    expect(config('api', 'ws')).toEqual({ name: 'ws', port: 502 });
  });

  it('[02 §10.4] without a kv entry kv is added and spawned, and every other instance links it', async () => {
    await writeStatic(TWO_AND_AN_API);

    await started();

    expect(fake.spawned.filter((s) => s.id === 'kv')).toMatchObject([
      { kind: 'driver', type: 'kv-store', placement: 'worker_thread' },
    ]);
    for (const spawn of fake.spawned.filter((s) => s.id !== 'kv')) {
      expect(spawn.links.filter((link) => link === 'kv')).toEqual(['kv']);
    }
  });

  it('[02 §10.4] kv configure settles before any other configure begins', async () => {
    await writeStatic(TWO_AND_AN_API);
    const release = held('driver', 'kv', 'configure');

    const starting = start();
    await until(() => {
      expect(calls()).toContain('configure driver kv');
    });
    expect(calls()).toEqual(['configure driver kv']);
    release();
    await starting;

    expect(calls()).toHaveLength(10);
  });

  it('[02 §7] a rejected kv configure: the others are still configured and started', async () => {
    await writeStatic(TWO_AND_AN_API);
    script('driver', 'kv', (runner) => {
      runner.failAt('configure');
    });

    await started();

    for (const id of ['PLC', 'EXT']) {
      expect(callsOf('driver', id)).toEqual(['configure', 'start']);
    }
    expect(callsOf('api', 'ws')).toEqual(['configure', 'start']);
  });

  it('[05 §13] no start() fires before every configure() has settled', async () => {
    await writeStatic(TWO_AND_AN_API);
    const release = held('driver', 'PLC', 'configure');

    const starting = start();
    await until(() => {
      expect(calls().filter((call) => call.startsWith('configure'))).toHaveLength(5);
    });
    expect(calls().filter((call) => call.startsWith('start'))).toEqual([]);
    release();
    await starting;

    expect(calls().filter((call) => call.startsWith('start'))).toHaveLength(5);
  });

  it('[02 §7] all instances are spawned before the first configure', async () => {
    await writeStatic(TWO_AND_AN_API);
    let spawnedAtFirstCall: number | undefined;
    script('driver', 'kv', (runner) => {
      const configure = runner.configure.bind(runner);
      runner.configure = (config) => {
        spawnedAtFirstCall = fake.spawned.length;
        return configure(config);
      };
    });

    await started();

    expect(spawnedAtFirstCall).toBe(5);
  });

  it.each(['configure', 'start'] as const)(
    '[02 §7] a rejected %s is logged, the others start and the daemon is up',
    async (method) => {
      await writeStatic(TWO_AND_AN_API);
      script('driver', 'PLC', (runner) => {
        runner.failAt(method, new Error(`PLC cannot ${method}`));
      });

      const result = await start();

      expect(result.ok).toBe(true);
      expect(callsOf('driver', 'EXT')).toEqual(['configure', 'start']);
      expect(callsOf('api', 'ws')).toEqual(['configure', 'start']);
      expect(callsOf('driver', 'kv')).toEqual(['configure', 'start']);
      expect(errors().map((line) => JSON.stringify(line))).toContainEqual(
        expect.stringContaining('PLC'),
      );
    },
  );
});

describe("the daemon's log file", () => {
  it('[05 §13] with main.logging.file each runner gets it right after spawn, before configure', async () => {
    const file = join(root, 'kapsle.log');
    await writeStatic(`main: { logging: { file: ${file} } }\n${TWO_AND_AN_API}`);

    await started();

    expect(calls().slice(0, ALL.length).sort()).toEqual(
      ALL.map((name) => `setDaemonLogFile ${name}`),
    );
    const sent = fake.calls.filter((call) => call.method === 'setDaemonLogFile');
    expect(sent.map((call) => call.args)).toEqual(ALL.map(() => [file]));
  });

  it('[05 §13] without main.logging.file setDaemonLogFile is not called', async () => {
    await writeStatic(`main: { logging: { level: debug } }\n${TWO_AND_AN_API}`);

    await started();

    expect(fake.calls.filter((call) => call.method === 'setDaemonLogFile')).toEqual([]);
    expect(calls()).toHaveLength(10);
  });
});

describe('private links of an api', () => {
  /** `[kind id, list]` of every `setPrivateLinks`, by instance, each list sorted. */
  const sent = (): [string, string[]][] =>
    fake.calls
      .filter((call) => call.method === 'setPrivateLinks')
      .map((call): [string, string[]] => [
        `${call.kind} ${call.id}`,
        z.array(z.string()).parse(call.args[0]).sort(),
      ])
      .sort(([a], [b]) => a.localeCompare(b));

  const DRIVERS = `
drivers:
  PLC: { type: module-ok, name: plc }
  EXT: { type: module-ok, name: ext, peers: [PLC] }
`;
  const startWith = async (...apis: string[]): Promise<void> => {
    await writeStatic(`${DRIVERS}apis:\n${apis.map((api) => `  ${api}\n`).join('')}`);
    await started();
  };

  it('[05 §13] a link only a nested plugin declares is private', async () => {
    await installModules(builtInRoot, ['module-nested']);

    await startWith(
      'ws: { type: module-nested, drivers: [PLC], part: { use: linking-part, config: { peer: EXT } } }',
    );

    expect(sent()).toEqual([['api ws', ['EXT']]]);
  });

  it('[05 §13] a link that drivers: holds too is not private', async () => {
    await startWith('ws: { type: module-ok, name: ws, drivers: [PLC], peers: [PLC, EXT] }');

    expect(sent()).toEqual([['api ws', ['EXT']]]);
  });

  it('[05 §13] kv is not private', async () => {
    await startWith('ws: { type: module-ok, name: ws, peers: [kv, EXT] }');

    expect(sent()).toEqual([['api ws', ['EXT']]]);
  });

  it("[02 §8] the list is the declared links not in drivers:, with '*' expanded", async () => {
    await startWith(
      "all: { type: module-ok, name: a, drivers: ['*'], peers: [EXT, main] }",
      'none: { type: module-ok, name: b, peers: [EXT, PLC, kv] }',
    );

    expect(sent()).toEqual([
      ['api all', ['main']],
      ['api none', ['EXT', 'PLC']],
    ]);
  });

  it('[02 §8] sent right after spawn to an api with private links, only then', async () => {
    await startWith(
      'ws: { type: module-ok, name: ws, drivers: [PLC], peers: [EXT] }',
      'plain: { type: module-ok, name: plain, drivers: [PLC] }',
    );

    expect(sent()).toEqual([['api ws', ['EXT']]]);
    expect(calls()[0]).toBe('setPrivateLinks api ws');
    expect(callsOf('api', 'ws')).toEqual(['configure', 'start']);
  });

  it('[02 §10.7] no driver gets setPrivateLinks at startup', async () => {
    // the driver EXT has a link of its own, and no `drivers:`
    await startWith('ws: { type: module-ok, name: ws, peers: [PLC] }');

    expect(sent()).toEqual([['api ws', ['PLC']]]);
  });
});

describe('stop', () => {
  const stops = (): string[] => calls().filter((call) => call.startsWith('stop'));

  it('[02 §8] no driver stops before every api has stopped', async () => {
    await writeStatic(`${TWO_AND_AN_API}  second: { type: module-ok, name: s, drivers: [EXT] }\n`);
    const release = held('api', 'ws', 'stop');
    const daemon = await started();

    const stopping = stop(daemon);
    await until(() => {
      expect(stops()).toContain('stop api ws');
    });
    expect(stops().filter((call) => call.startsWith('stop driver'))).toEqual([]);
    release();
    await stopping;

    expect(stops().slice(0, 2).sort()).toEqual(['stop api second', 'stop api ws']);
    expect(stops()).toHaveLength(6);
  });

  it('[02 §8] kv stops only after every other driver has stopped', async () => {
    await writeStatic(TWO_AND_AN_API);
    const release = held('driver', 'PLC', 'stop');
    const daemon = await started();

    const stopping = stop(daemon);
    await until(() => {
      expect(stops()).toContain('stop driver PLC');
    });
    expect(stops()).not.toContain('stop driver kv');
    release();
    await stopping;

    expect(stops().at(-1)).toBe('stop driver kv');
    expect(stops()).toHaveLength(5);
  });

  it.each(['configure', 'start'] as const)(
    '[02 §8] an instance that failed at %s is stopped too',
    async (method) => {
      await writeStatic(TWO_AND_AN_API);
      script('driver', 'PLC', (runner) => {
        runner.failAt(method);
      });
      const daemon = await started();

      await stop(daemon);

      expect(stops().sort()).toEqual([
        'stop api ws',
        'stop driver EXT',
        'stop driver PLC',
        'stop driver kv',
        'stop driver main',
      ]);
    },
  );

  it('[02 §8] what is logged during shutdown is in the log file when stop resolves', async () => {
    const file = join(root, 'kapsle.log');
    await writeStatic(`main: { logging: { file: ${file} } }\n${TWO_AND_AN_API}`);
    script('driver', 'kv', (runner) => {
      const stopRunner = runner.stop.bind(runner);
      runner.stop = async () => {
        await stopRunner();
        sinks.log.warn('kv has stopped');
      };
    });
    const daemon = await started();

    // kv stops last, so this is the last thing there is to log
    await stop(daemon);

    await expect(readFile(file, 'utf8')).resolves.toContain('kv has stopped');
  });
});

describe('a missing static file', () => {
  const DEFAULT: Value = { drivers: { PLC: { type: 'module-ok', name: 'default' } } };

  it('[basics/01 §3.2] reads as the default the daemon was started with', async () => {
    const result = await start(DEFAULT);

    expect(result.ok).toBe(true);
    expect(spawned()).toEqual(['driver PLC', 'driver kv', 'driver main']);
    expect(fake.runner('driver', 'PLC').calls[0]?.args[0]).toMatchObject({ name: 'default' });
  });

  it('[basics/01 §3.2] without a default it fails the start and nothing is spawned', async () => {
    const result = await start();

    expect(result).toMatchObject({ ok: false, kind: 'config' });
    expect(fake.spawned).toEqual([]);
  });

  it('[basics/01 §3.2] a static file that exists is read instead of the default', async () => {
    await writeStatic('drivers: { EXT: { type: module-ok, name: ext } }\n');

    await start(DEFAULT);

    expect(spawned()).toEqual(['driver EXT', 'driver kv', 'driver main']);
  });

  it('[basics/01 §3.2] a reload reads it as the default again', async () => {
    const result = await start(DEFAULT);
    if (!result.ok) throw new Error(`not started: ${JSON.stringify(result)}`);

    await expect(result.daemon.reload()).resolves.toMatchObject({ ok: true });
  });
});

describe('the runtime directory', () => {
  it('[05 §11] in user mode a runtime directory open to others stops the start', async () => {
    await mkdir(runtimeDir);
    await chmod(runtimeDir, 0o755);
    await writeStatic(TWO_AND_AN_API);

    const result = await start();

    expect(result).toEqual({
      ok: false,
      kind: 'runtime-dir',
      path: runtimeDir,
      reason: 'open-to-others',
    });
    expect(errors().length).toBeGreaterThan(0);
    expect(fake.spawned).toEqual([]);
  });
});
