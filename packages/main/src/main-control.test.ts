import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  assembleManifest,
  createPluginRegistry,
  type ApplyResult,
  type ControlSnapshot,
  type DynamicFile,
  type InstanceInfo,
  type InstanceKey,
  type InstanceKind,
  type MainControl,
  type ModuleDescriptor,
  type ReloadProgress,
  type Value,
} from '@kapsle/module-sdk';
import { FakeCalendarClock, FakeClock, FakeLogger } from '@kapsle/module-sdk/testing';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { z } from 'zod';

import { startDaemon, type Daemon, type DaemonOptions } from './daemon.js';
import { createRunnerFactory, type RunnerFactory } from './runner-factory.js';
import { FakeLinkNet } from './testing/fake-link-net.js';
import { FakeRunnerFactory } from './testing/fake-runner-factory.js';
import type { FakeRunner } from './testing/fake-runner.js';
import { FakeWorkerHandle } from './testing/fake-worker-handle.js';
import { installModules } from './testing/module-fixtures.js';

type Entry = Readonly<Record<string, Value>>;
type Entries = Readonly<Record<string, Entry>>;
interface Config {
  readonly main?: Entry;
  readonly drivers?: Entries;
  readonly apis?: Entries;
}
interface Dynamic {
  readonly revision: number;
  readonly drivers?: Entries;
  readonly apis?: Entries;
}

const logged = z.record(z.string(), z.unknown());
const MODULES = fileURLToPath(new URL('../tests/fixtures/modules/', import.meta.url));

/** A driver with a sensitive member (03 §4). */
const VAULT = `
export default ({ Values }) => ({
  meta: { label: { en: 'Vault' } },
  config: Values.struct({
    host: Values.string({ default: '10.0.0.1' }),
    password: Values.optional(Values.string({ sensitive: true, maxLength: 16 })),
  }),
  isConfigEqual: () => false,
  createInstance: () => ({ configure() {}, start() {}, drain() {}, stop() {} }),
});
`;

let root: string;
let builtInRoot: string;
let stateDir: string;
let configDir: string;
let stdout: string;
let fake: FakeRunnerFactory;
let scripts: Map<string, (runner: FakeRunner) => void>;
let calendar: FakeCalendarClock;
/** The number of runner calls at each `exit`. */
let exits: number[];
let daemons: Daemon[];
let releases: (() => void)[];
let handles: FakeWorkerHandle[];

beforeEach(async () => {
  root = await mkdtemp(join(tmpdir(), 'kapsle-control-'));
  builtInRoot = join(root, 'node_modules');
  stateDir = join(root, 'state');
  configDir = join(root, 'config');
  await mkdir(join(stateDir, 'config', 'revisions'), { recursive: true });
  await mkdir(configDir);
  await installModules(builtInRoot, ['module-host', 'module-kv-store', 'module-main', 'module-ok']);
  // the fixture `kv-store` is never equal to itself; here `kv` changes only with its entry (02 §5)
  const kvModule = join(builtInRoot, 'module-kv-store', 'dist', 'index.js');
  const source = readFileSync(kvModule, 'utf8');
  await writeFile(
    kvModule,
    source.replace('() => false', '(prev, next) => prev.path === next.path'),
  );
  await installVault();
  stdout = '';
  fake = new FakeRunnerFactory();
  scripts = new Map();
  calendar = new FakeCalendarClock('2026-01-01T00:00:00Z');
  exits = [];
  daemons = [];
  releases = [];
  handles = [];
});

afterEach(async () => {
  for (const release of releases) release();
  await Promise.all(daemons.map((daemon) => daemon.stop()));
  for (const handle of handles) await handle.terminate();
  await rm(root, { recursive: true, force: true });
});

/** `requires` is that of the package (04 §3). */
async function installVault(requires: Readonly<Record<string, string>> = {}): Promise<void> {
  const dir = join(builtInRoot, 'module-vault');
  await mkdir(join(dir, 'dist'), { recursive: true });
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'module-vault',
      version: '1.0.0',
      type: 'module',
      kapsle: {
        manifest: 2,
        requires,
        contributes: [{ kind: 'driver', id: 'module-vault', path: './dist/index.js' }],
      },
    }),
  );
  await writeFile(join(dir, 'dist', 'index.js'), VAULT);
}

/** A driver whose `isConfigEqual` throws, so that a reload of it fails after the checks. */
async function installTouchy(): Promise<void> {
  const dir = join(builtInRoot, 'module-touchy');
  await mkdir(join(dir, 'dist'), { recursive: true });
  await writeFile(
    join(dir, 'package.json'),
    JSON.stringify({
      name: 'module-touchy',
      version: '1.0.0',
      type: 'module',
      kapsle: {
        manifest: 2,
        contributes: [{ kind: 'driver', id: 'module-touchy', path: './dist/index.js' }],
      },
    }),
  );
  await writeFile(
    join(dir, 'dist', 'index.js'),
    VAULT.replace('() => false', "() => { throw new Error('no equality'); }"),
  );
}

// JSON is YAML
const writeStatic = (config: Config): Promise<void> =>
  writeFile(join(configDir, 'config.yaml'), JSON.stringify(config));

/** The dynamic file with its revision copy, so that it is no hand edit (03 §5.1). */
async function writeDynamic(dynamic: Dynamic, copy: Dynamic = dynamic): Promise<void> {
  await writeFile(join(stateDir, 'config.dynamic.yaml'), JSON.stringify(dynamic));
  const name = `${String(copy.revision).padStart(6, '0')}.yaml`;
  await writeFile(join(stateDir, 'config', 'revisions', name), JSON.stringify(copy));
}

const writeSecrets = (secrets: Record<string, Entry>): Promise<void> =>
  writeFile(join(stateDir, 'config.secrets.yaml'), JSON.stringify(secrets), { mode: 0o600 });

/** The fake, with the script of a runner applied as it is spawned. */
const factory: RunnerFactory = {
  spawn: (descriptor, kind, id, type, placement, links) => {
    const runner = fake.spawn(descriptor, kind, id, type, placement, links);
    scripts.get(`${kind} ${id}`)?.(fake.runner(kind, id));
    return runner;
  },
};

/** Starts the daemon on the files there are; `control` is what the runner factory got. */
async function boot(options: Partial<DaemonOptions> = {}, exit?: () => void) {
  let given: MainControl | undefined;
  const result = await startDaemon(
    {
      builtInRoot,
      stateDir,
      configDir,
      kapsleVersion: '1.4.0',
      runtime: { mode: 'user', override: join(root, 'run') },
      ...options,
    },
    {
      stdout: new Writable({
        write(chunk, _encoding, done) {
          stdout += String(chunk);
          done();
        },
      }),
      calendar,
      exit: () => {
        exits.push(fake.calls.length);
        exit?.();
      },
      createRunnerFactory: (factoryOptions) => {
        given = factoryOptions.mainControl;
        return factory;
      },
    },
  );
  if (!result.ok) throw new Error(`not started: ${JSON.stringify(result)}`);
  daemons.push(result.daemon);
  if (given === undefined) throw new Error('the factory got no mainControl');
  return { daemon: result.daemon, control: given };
}

async function started(config: Config, dynamic?: Dynamic) {
  await writeStatic(config);
  if (dynamic !== undefined) await writeDynamic(dynamic);
  return boot();
}

/** An entry of `module-ok`; only `marker` makes two of its configs differ. */
const ok = (name: string, keys: Entry = {}): Entry => ({ type: 'module-ok', name, ...keys });
const DYNAMIC = { dynamicConfig: true };

function info(control: MainControl, key: InstanceKey): InstanceInfo {
  const found = control.snapshot().instances.find((instance) => instance.key === key);
  if (found === undefined) throw new Error(`no instance ${key}`);
  return found;
}

/** Every snapshot pushed from now on. */
function pushed(control: MainControl): ControlSnapshot[] {
  const all: ControlSnapshot[] = [];
  control.onChange((snapshot) => all.push(snapshot));
  return all;
}

const reloadOf = (control: MainControl): ReloadProgress | undefined =>
  control.snapshot().config.reload;

const phase = (control: MainControl, expected: ReloadProgress['phase']) =>
  vi.waitFor(() => {
    expect(reloadOf(control)?.phase).toBe(expected);
  });

/** `method kind id` of every call from `from` on. */
const callsFrom = (from: number): string[] =>
  fake.calls.slice(from).map((c) => `${c.method} ${c.kind} ${c.id}`);

/** The methods called on one instance from `from` on. */
const methodsOf = (kind: InstanceKind, id: string, from: number): string[] =>
  fake.calls
    .slice(from)
    .filter((c) => c.kind === kind && c.id === id)
    .map((c) => c.method);

function hold(
  kind: InstanceKind,
  id: string,
  method: 'prepareReload' | 'commitReload' | 'stop',
): () => void {
  const release = fake.runner(kind, id).hold(method);
  releases.push(release);
  return release;
}

/** A `MainControl` whose snapshot and answers a test sets. */
class TestControl implements MainControl {
  readonly #listeners: ((s: ControlSnapshot) => void)[] = [];
  #revision = 1;
  /** `restart <key>`, `reload` and `restartDaemon`, as they arrive. */
  readonly made: string[] = [];
  /** How a call ends from now on. */
  answer: () => Promise<void> = () => Promise.resolve();

  snapshot(): ControlSnapshot {
    return {
      config: { mode: 'dynamic', revision: this.#revision, drivers: {}, apis: {}, issues: [] },
      instances: [],
      plugins: {
        registry: 'https://registry.test',
        locked: false,
        roots: { builtin: '/b' },
        kapsleVersion: '1.4.0',
      },
      nested: {},
    };
  }

  onChange(cb: (s: ControlSnapshot) => void): void {
    this.#listeners.push(cb);
  }

  change(revision: number): void {
    this.#revision = revision;
    for (const listener of this.#listeners) listener(this.snapshot());
  }

  validate: MainControl['validate'] = () => Promise.reject(new Error('not scripted'));
  apply: MainControl['apply'] = () => Promise.reject(new Error('not scripted'));
  restart = (key: InstanceKey) => this.#make(`restart ${key}`);
  reload = () => this.#make('reload');
  restartDaemon = () => this.#make('restartDaemon');

  #make(call: string): Promise<void> {
    this.made.push(call);
    return this.answer();
  }
}

/** Real runners over `FakeWorkerHandle`, with `control` for the `main` driver. */
async function hosted(control: MainControl) {
  const { manifest } = await assembleManifest({
    roots: [{ source: 'builtin', path: MODULES }],
    disabled: [],
    kapsleVersion: '1.4.0',
  });
  const registry = createPluginRegistry(manifest, {
    driver: { driverKit: {}, modbus: {}, line: {} },
    api: { ws: {} },
  });
  const net = new FakeLinkNet({ joined: true });
  const clock = new FakeClock();
  /** Per host: hands its runner a message, as if the thread had posted it. */
  const receivers: ((msg: Value) => void)[] = [];
  /** The lines the instances logged. */
  const written: string[] = [];
  const runners = createRunnerFactory(
    {
      runtimeDir: '/run/kapsle',
      stateDir: '/srv/kapsle-state',
      configDir: '/etc/kapsle-config',
      clock,
      sinks: { log: new FakeLogger(), write: (_source, message) => written.push(message.msg) },
      mainControl: control,
    },
    {
      net,
      host: () => {
        const handle = new FakeWorkerHandle({ net, clock });
        const listen = handle.onMessage.bind(handle);
        handle.onMessage = (cb) => {
          receivers.push(cb);
          listen(cb);
        };
        handles.push(handle);
        return handle;
      },
    },
  );

  async function spawn(type: string, kind: InstanceKind, id: string) {
    const module = await registry.resolve<ModuleDescriptor<unknown>>(kind, type);
    return runners.spawn(module, kind, id, type, 'worker_thread', [], manifest);
  }

  /** `module-control`, configured and started. */
  async function controlled(
    kind: InstanceKind,
    id: string,
    keys: {
      readonly calls?: readonly string[];
      readonly throws?: 'onChange';
      readonly candidate?: DynamicFile;
      readonly baseRevision?: number;
    } = {},
  ) {
    const events = join(root, `events-${kind}-${id}`);
    const runner = await spawn('module-control', kind, id);
    const config = { name: id, events, ...keys };
    await runner.configure(config);
    await runner.start();
    const lines = (): Record<string, unknown>[] =>
      readFileSync(events, 'utf8')
        .split('\n')
        .filter((line) => line !== '')
        .map((line) => logged.parse(JSON.parse(line)));
    return { runner, config, lines };
  }

  return { spawn, controlled, receivers, written };
}

describe('the channel to the main driver', () => {
  it('[03 §2.2] the runner of the `main` driver gives its instance ctx.mainControl', async () => {
    const { controlled } = await hosted(new TestControl());

    const main = await controlled('driver', 'main');

    expect(main.lines()).toContainEqual(expect.objectContaining({ event: 'control', has: true }));
    expect(main.lines()).toContainEqual(
      expect.objectContaining({ event: 'snapshot', revision: 1 }),
    );
  });

  it("[03 §2.2] `unmoved` of the snapshot reaches the `main` driver's instance", async () => {
    const control = new TestControl();
    const snapshot = control.snapshot.bind(control);
    control.snapshot = () => ({ ...snapshot(), unmoved: [6, 7] });
    const { controlled } = await hosted(control);

    const main = await controlled('driver', 'main');
    control.change(2);

    const unmoved = [6, 7];
    await vi.waitFor(() => {
      expect(main.lines()).toContainEqual(expect.objectContaining({ event: 'snapshot', unmoved }));
      expect(main.lines()).toContainEqual(expect.objectContaining({ event: 'change', unmoved }));
    });
  });

  it("[03 §2.2] `nested` and `kapsleVersion` reach the `main` driver's instance", async () => {
    const control = new TestControl();
    const snapshot = control.snapshot.bind(control);
    const nested: ControlSnapshot['nested'] = {
      'drivers.DALI1': [
        { kind: 'dali-controller', id: 'acme.dali-usb' },
        { kind: 'fixture-part', id: 'inner' },
      ],
      'apis.ws': [{ kind: 'ws-extension', id: 'auth' }],
    };
    control.snapshot = () => {
      const { plugins, ...rest } = snapshot();
      return { ...rest, plugins: { ...plugins, kapsleVersion: '2.7.3' }, nested };
    };
    const { controlled } = await hosted(control);

    const main = await controlled('driver', 'main');
    control.change(2);

    const both = { nested, kapsleVersion: '2.7.3' };
    await vi.waitFor(() => {
      expect(main.lines()).toContainEqual(expect.objectContaining({ event: 'snapshot', ...both }));
      expect(main.lines()).toContainEqual(expect.objectContaining({ event: 'change', ...both }));
    });
  });

  it('[02 §8] no other instance gets it: other drivers, `kv`, apis', async () => {
    const { controlled } = await hosted(new TestControl());

    const main = await controlled('driver', 'main');
    const others = [
      await controlled('driver', 'ext1'),
      await controlled('driver', 'kv'),
      await controlled('api', 'ws'),
    ];

    expect(main.lines()).toContainEqual(expect.objectContaining({ has: true }));
    for (const other of others) {
      expect(other.lines()).toEqual([expect.objectContaining({ event: 'control', has: false })]);
    }
  });

  it('[03 §2.2] a fresh instance of the `main` driver after a reload sees the snapshot of now', async () => {
    const control = new TestControl();
    const { controlled } = await hosted(control);
    const main = await controlled('driver', 'main');
    control.change(2);
    await vi.waitFor(() => {
      expect(main.lines()).toContainEqual(
        expect.objectContaining({ event: 'change', revision: 2 }),
      );
    });

    // no `reload` in the module: the instance is stopped and a fresh one is made
    await main.runner.prepareReload(main.config, []);
    control.change(3);
    await main.runner.commitReload(main.config, []);

    await vi.waitFor(() => {
      const snapshots = main.lines().filter((line) => line['event'] === 'snapshot');
      expect(snapshots.map((line) => line['revision'])).toEqual([1, 3]);
    });
  });
});

describe('calls from the main driver', () => {
  const CALLS = ['restart drivers.A', 'reload', 'restartDaemon'];
  const answered = (lines: Record<string, unknown>[]) =>
    lines.filter(({ event }) => event === 'answer' || event === 'refused');

  it('[02 §8] restart, reload and restartDaemon reach main and are answered', async () => {
    const control = new TestControl();
    const { controlled } = await hosted(control);

    const main = await controlled('driver', 'main', { calls: CALLS });

    await vi.waitFor(() => {
      expect(answered(main.lines())).toEqual(CALLS.map((call) => ({ event: 'answer', call })));
    });
    expect(control.made).toEqual(CALLS);
  });

  it('[02 §8] a call that main refuses is rejected in the instance, with why', async () => {
    const control = new TestControl();
    const message = 'unknown-instance: drivers.A';
    control.answer = () => Promise.reject(new Error(message));
    const { controlled } = await hosted(control);

    const main = await controlled('driver', 'main', { calls: CALLS });

    await vi.waitFor(() => {
      expect(answered(main.lines())).toEqual(
        CALLS.map((call) => ({ event: 'refused', call, message })),
      );
    });
  });

  it('[02 §8] a call that is open or made when the instance stops is rejected', async () => {
    const control = new TestControl();
    control.answer = () => new Promise<void>(() => undefined);
    const { controlled } = await hosted(control);
    const main = await controlled('driver', 'main', { calls: ['restart drivers.A', 'reload'] });
    await vi.waitFor(() => {
      expect(control.made).toEqual(['restart drivers.A']);
    });

    await main.runner.stop();

    await vi.waitFor(() => {
      expect(answered(main.lines())).toEqual([
        expect.objectContaining({ event: 'refused', call: 'restart drivers.A' }),
        expect.objectContaining({ event: 'refused', call: 'reload' }),
      ]);
    });
    expect(control.made).toEqual(['restart drivers.A']);
  });

  const CANDIDATE: DynamicFile = {
    revision: 4,
    drivers: { A: { type: 'module-ok', run: 'child_process', name: 'a', list: [{ n: 1 }] } },
    apis: { ws: { type: 'module-ok', drivers: ['*'], name: 'ws' } },
  };
  const CHANGE_CALLS = { calls: ['validate', 'apply'], candidate: CANDIDATE, baseRevision: 4 };

  it('[03 §2.2] validate and apply reach main; its answers come back', async () => {
    const control = new TestControl();
    const validation: Awaited<ReturnType<MainControl['validate']>> = {
      issues: [{ path: ['drivers', 'A'], code: 'rule', rule: 'cycle', message: { en: 'cycle' } }],
      plan: { 'drivers.A': 'start' },
    };
    const result: ApplyResult = { outcome: 'applied', revision: 5, plan: { 'apis.ws': 'links' } };
    const got: unknown[] = [];
    control.validate = (candidate) => {
      got.push(['validate', candidate]);
      return Promise.resolve(validation);
    };
    control.apply = (candidate, baseRevision) => {
      got.push(['apply', candidate, baseRevision]);
      return Promise.resolve(result);
    };
    const { controlled } = await hosted(control);

    const main = await controlled('driver', 'main', CHANGE_CALLS);

    await vi.waitFor(() => {
      expect(answered(main.lines())).toEqual([
        { event: 'answer', call: 'validate', result: validation },
        { event: 'answer', call: 'apply', result },
      ]);
    });
    expect(got).toEqual([
      ['validate', CANDIDATE],
      ['apply', CANDIDATE, 4],
    ]);
  });

  it('[02 §8] a validate or apply that main refuses is rejected in the instance', async () => {
    const control = new TestControl();
    control.validate = () => Promise.reject(new Error('validate broke'));
    control.apply = () => Promise.reject(new Error('apply broke'));
    const { controlled } = await hosted(control);

    const main = await controlled('driver', 'main', CHANGE_CALLS);

    await vi.waitFor(() => {
      expect(answered(main.lines())).toEqual([
        { event: 'refused', call: 'validate', message: 'validate broke' },
        { event: 'refused', call: 'apply', message: 'apply broke' },
      ]);
    });
  });

  it('[02 §8] a validate open and an apply made when the instance stops are rejected', async () => {
    const control = new TestControl();
    const made: string[] = [];
    control.validate = () => {
      made.push('validate');
      return new Promise(() => undefined);
    };
    control.apply = () => {
      made.push('apply');
      return new Promise(() => undefined);
    };
    const { controlled } = await hosted(control);
    const main = await controlled('driver', 'main', CHANGE_CALLS);
    await vi.waitFor(() => {
      expect(made).toEqual(['validate']);
    });

    await main.runner.stop();

    const closed: unknown = expect.stringContaining('closed');
    await vi.waitFor(() => {
      expect(answered(main.lines())).toEqual([
        { event: 'refused', call: 'validate', message: closed },
        { event: 'refused', call: 'apply', message: closed },
      ]);
    });
    expect(made).toEqual(['validate']);
  });

  it('[02 §8] a call posted by another instance is not made', async () => {
    const control = new TestControl();
    const { controlled, receivers } = await hosted(control);
    await controlled('driver', 'main');
    await controlled('driver', 'ext1');
    const call = { op: 'controlCall', id: 1, method: 'restartDaemon' };

    receivers[1]?.(call);
    expect(control.made).toEqual([]);

    // the same message from `main` is a call
    receivers[0]?.(call);
    expect(control.made).toEqual(['restartDaemon']);
  });

  it('[03 §2.2] an onChange callback that throws in the instance does not stop the others', async () => {
    const control = new TestControl();
    const { controlled, written } = await hosted(control);
    const main = await controlled('driver', 'main', { throws: 'onChange' });

    control.change(2);
    control.change(3);

    await vi.waitFor(() => {
      const changes = main.lines().filter(({ event }) => event === 'change');
      expect(changes.map(({ revision }) => revision)).toEqual([2, 3]);
    });
    await vi.waitFor(() => {
      expect(written).toContain('onChange of mainControl failed');
    });
    expect(main.runner.state).toBe('running');
  });
});

describe('snapshot: plugins and config', () => {
  it('[03 §2.2] snapshot().plugins has the defaults filled in and the built-in root, no `system`', async () => {
    const { control } = await started({});

    const { plugins } = control.snapshot();

    expect(plugins).toEqual({
      registry: 'https://registry.npmjs.org',
      locked: false,
      roots: { builtin: builtInRoot },
      kapsleVersion: '1.4.0',
    });
    expect(Object.keys(plugins.roots)).toEqual(['builtin']);
  });

  it('[03 §2.2] snapshot().plugins has the system root and main.plugins.packages when there are any', async () => {
    const systemRoot = join(root, 'system');
    await mkdir(systemRoot);
    const packages = { 'module-absent': '1.0.0' };
    await writeStatic({ main: { plugins: { locked: true, packages } } });

    const { control } = await boot({ systemRoot });

    expect(control.snapshot().plugins).toMatchObject({
      locked: true,
      packages,
      roots: { builtin: builtInRoot, system: systemRoot },
    });
  });

  it('[03 §2.2] a reload that changes main.plugins fires onChange with the new settings', async () => {
    const { daemon, control } = await started({});
    const seen = pushed(control);

    await writeStatic({ main: { plugins: { registry: 'https://npm.test', locked: true } } });
    await daemon.reload();

    await vi.waitFor(() => {
      expect(seen.at(-1)?.plugins).toMatchObject({ registry: 'https://npm.test', locked: true });
    });
  });

  it('[03 §2.2] snapshot().plugins.kapsleVersion is the release the assembly used', async () => {
    await installVault({ kapsle: '2.7.3' });
    await writeStatic({});
    // a built-in package whose `requires` is not met is fatal (04 §7)
    await expect(boot({ kapsleVersion: '2.7.4' })).rejects.toThrow();

    const { control } = await boot({ kapsleVersion: '2.7.3' });

    expect(control.snapshot().plugins.kapsleVersion).toBe('2.7.3');
  });

  it('[03 §2.2] kapsleVersion is the same after a reload that changes main.plugins', async () => {
    await writeStatic({});
    const { daemon, control } = await boot({ kapsleVersion: '2.7.3' });
    const seen = pushed(control);

    await writeStatic({ main: { plugins: { registry: 'https://npm.test' } } });
    expect(await daemon.reload()).toMatchObject({ ok: true });

    expect(seen.at(-1)?.plugins).toMatchObject({
      registry: 'https://npm.test',
      kapsleVersion: '2.7.3',
    });
    expect(new Set(seen.map(({ plugins }) => plugins.kapsleVersion))).toEqual(new Set(['2.7.3']));
  });

  it('[03 §2.3] config has `mode` static and `revision` 0 without a dynamic file', async () => {
    const { control } = await started({});

    expect(control.snapshot().config).toMatchObject({ mode: 'static', revision: 0, issues: [] });
  });

  it('[03 §2.3] config has `mode` dynamic and the revision of the dynamic file', async () => {
    const { control } = await started({ main: DYNAMIC }, { revision: 7 });

    expect(control.snapshot().config).toMatchObject({ mode: 'dynamic', revision: 7 });
  });

  it('[03 §2.3] config entries have `source`, head and body as in the file, no defaults', async () => {
    const plc = ok('plc');
    const ext = ok('ext', { run: 'child_process', peers: ['PLC'] });
    const ws = ok('ws', { drivers: ['*'] });
    const { control } = await started(
      { main: DYNAMIC, drivers: { PLC: plc } },
      { revision: 1, drivers: { EXT: ext }, apis: { ws } },
    );

    const { drivers, apis } = control.snapshot().config;

    expect(drivers).toEqual({
      PLC: { source: 'static', state: 'active', entry: plc },
      EXT: { source: 'dynamic', state: 'active', entry: ext },
    });
    expect(apis).toEqual({ ws: { source: 'dynamic', state: 'active', entry: ws } });
  });

  it('[03 §2.3] a left-out entry is `left-out`, its issues are in config.issues', async () => {
    const { control } = await started(
      { main: DYNAMIC },
      { revision: 1, drivers: { BAD: { type: 'module-ok' }, PLC: ok('plc') } },
    );

    const { drivers, issues } = control.snapshot().config;

    expect(drivers['BAD']).toMatchObject({ source: 'dynamic', state: 'left-out' });
    expect(drivers['PLC']).toMatchObject({ state: 'active' });
    expect(issues).toContainEqual(expect.objectContaining({ path: ['drivers', 'BAD', 'name'] }));
    expect(control.snapshot().instances.map(({ key }) => key)).not.toContain('drivers.BAD');
  });

  it('[03 §3.1] a dynamic entry that is no valid Entry has no view, only its issue', async () => {
    const out = ['drivers.TEXT', 'drivers.UNTYPED', 'drivers.RUN', 'apis.ws'];
    await writeStatic({ main: DYNAMIC });
    await writeFile(
      join(stateDir, 'config.dynamic.yaml'),
      JSON.stringify({
        revision: 1,
        drivers: {
          TEXT: 'no mapping',
          UNTYPED: { name: 'untyped' },
          RUN: ok('run', { run: 'thread' }),
          PLC: ok('plc'),
        },
        apis: { ws: ok('ws', { drivers: 5 }) },
      }),
    );

    const { control } = await boot();

    const { drivers, apis, issues } = control.snapshot().config;
    const at = issues.map(({ path }) => path.slice(0, 2).join('.'));
    expect(at).toEqual(expect.arrayContaining(out));
    expect(drivers['PLC']).toMatchObject({ state: 'active' });
    expect(Object.keys(drivers)).toEqual(['PLC']);
    expect(apis).toEqual({});
    const keys = control.snapshot().instances.map(({ key }) => key);
    expect(keys.filter((key) => out.includes(key))).toEqual([]);
  });

  it('[03 §2.2] an onChange callback that throws in main does not stop the others', async () => {
    const { daemon, control } = await started({});
    control.onChange(() => {
      throw new Error('listener of the test');
    });
    const seen = pushed(control);

    await writeStatic({ drivers: { PLC: ok('plc') } });

    expect(await daemon.reload()).toMatchObject({ ok: true });
    expect(seen.at(-1)?.instances.map(({ key }) => key)).toContain('drivers.PLC');
    expect(stdout).toContain('onChange of mainControl failed');
  });

  it('[03 §2.3] a dynamic file that does not parse is an issue at [`dynamic`]', async () => {
    await writeStatic({ main: DYNAMIC, drivers: { PLC: ok('plc') } });
    await writeFile(join(stateDir, 'config.dynamic.yaml'), 'drivers: {\n');

    const { control } = await boot();

    const { drivers, issues } = control.snapshot().config;
    expect(issues).toContainEqual(expect.objectContaining({ path: ['dynamic'] }));
    expect(Object.keys(drivers)).toEqual(['PLC']);
  });

  it('[02 §7.1] a changed dynamicConfig is `restart-needed` in config.issues', async () => {
    const { daemon, control } = await started({});

    await writeStatic({ main: DYNAMIC });
    await daemon.reload();

    await vi.waitFor(() => {
      expect(control.snapshot().config.issues).toContainEqual(
        expect.objectContaining({ path: ['main', 'dynamicConfig'], rule: 'restart-needed' }),
      );
    });
    expect(control.snapshot().config.mode).toBe('static');
  });
});

describe('snapshot: secrets', () => {
  const vault = (password: Value): Entry => ({ type: 'module-vault', password });

  it('[03 §4] static secrets are { $secret: static }, dynamic ones refs', async () => {
    await writeSecrets({ k7f3q2mxa9: { owner: 'drivers.DYN', value: 'stored-pa55' } });
    const { control } = await started(
      { main: DYNAMIC, drivers: { FIX: vault('typed-pa55') } },
      { revision: 1, drivers: { DYN: vault({ $secret: 'k7f3q2mxa9' }) } },
    );

    const { drivers } = control.snapshot().config;

    expect(drivers['FIX']?.entry).toEqual(vault({ $secret: 'static' }));
    expect(drivers['DYN']?.entry).toEqual(vault({ $secret: 'k7f3q2mxa9' }));
  });

  it('[03 §4] what no schema describes is `hidden`', async () => {
    const gone = { type: 'acme.gone', host: '10.0.0.7', pin: 1234 };
    const extra = { type: 'module-vault', extra: 'unknown-field' };
    await writeStatic({ main: DYNAMIC });
    await writeDynamic({ revision: 2, drivers: { GONE: gone, DYN: extra } }, { revision: 1 });

    const { control } = await boot();

    const hidden = { $secret: 'hidden' };
    const { drivers } = control.snapshot().config;
    expect(drivers['GONE']?.entry).toEqual({ type: 'acme.gone', host: hidden, pin: hidden });
    expect(drivers['DYN']?.entry).toEqual({ type: 'module-vault', extra: hidden });
  });

  it('[03 §4] an entry equal to the one in the newest revision copy is shown as it is', async () => {
    const gone = { type: 'acme.gone', host: '10.0.0.7' };
    await writeStatic({ main: DYNAMIC });
    // an older copy that differs, and the newest one
    await writeDynamic({ revision: 1, drivers: { GONE: { ...gone, host: 'old' } } });
    await writeDynamic({ revision: 2, drivers: { GONE: gone } });

    const { control } = await boot();

    expect(control.snapshot().config.drivers['GONE']?.entry).toEqual(gone);
  });

  it('[03 §4] no stored or typed secret is in a snapshot, an issue or a log line', async () => {
    await writeSecrets({ k7f3q2mxa9: { owner: 'drivers.REF', value: 'stored-pa55' } });
    await writeStatic({ main: DYNAMIC, drivers: { FIX: vault('static-pa55') } });
    await writeDynamic(
      {
        revision: 2,
        drivers: {
          REF: vault({ $secret: 'k7f3q2mxa9' }),
          TYPED: vault('typed-pa55'),
          LONG: vault('much-too-long-pa55-secret'),
          GONE: { type: 'acme.gone', password: 'gone-pa55' },
        },
      },
      { revision: 1 },
    );
    const { daemon, control } = await boot();
    const seen = pushed(control);

    await daemon.reload();

    await vi.waitFor(() => {
      expect(seen.length).toBeGreaterThan(0);
    });
    const shown = JSON.stringify([control.snapshot(), ...seen]) + stdout;
    const secrets = ['stored-pa55', 'static-pa55', 'typed-pa55', 'much-too-long', 'gone-pa55'];
    for (const secret of secrets) expect(shown).not.toContain(secret);
  });
});

describe('snapshot: instances', () => {
  const CONFIG = {
    main: DYNAMIC,
    drivers: { PLC: ok('plc'), EXT: ok('ext', { run: 'child_process', peers: ['PLC'] }) },
  };
  const APIS = { revision: 1, apis: { ws: ok('ws', { drivers: ['*'] }) } };

  it('[03 §2.3] instances have key, id, kind, type, placement, state and since', async () => {
    const { control } = await started(CONFIG, APIS);

    const running = {
      type: 'module-ok',
      state: 'running',
      since: new Date('2026-01-01T00:00:00Z'),
    };
    expect(info(control, 'drivers.EXT')).toMatchObject({
      ...running,
      id: 'EXT',
      kind: 'driver',
      placement: 'child_process',
    });
    expect(info(control, 'apis.ws')).toMatchObject({
      ...running,
      id: 'ws',
      kind: 'api',
      placement: 'worker_thread',
    });
    expect(info(control, 'drivers.kv')).toMatchObject({ type: 'kv-store', state: 'running' });
    expect(control.snapshot().instances).toHaveLength(5);
  });

  it('[03 §2.3] source is static, dynamic, or builtin for a `kv` in no file', async () => {
    const { control } = await started(CONFIG, APIS);

    expect(info(control, 'drivers.PLC').source).toBe('static');
    expect(info(control, 'apis.ws').source).toBe('dynamic');
    expect(info(control, 'drivers.kv').source).toBe('builtin');
    expect(control.snapshot().config.drivers).not.toHaveProperty('kv');
  });

  it("[03 §2.3] links are resolved, '*' expanded", async () => {
    const { control } = await started(CONFIG, APIS);

    const links = (key: InstanceKey) => [...info(control, key).links].sort();
    expect(links('apis.ws')).toEqual(['EXT', 'PLC', 'kv']);
    expect(links('drivers.EXT')).toEqual(['PLC', 'kv']);
    expect(links('drivers.kv')).toEqual([]);
  });

  it.each(['configure', 'start'] as const)(
    '[03 §2.3] an instance whose %s() failed shows lastError',
    async (method) => {
      scripts.set('driver PLC', (runner) => {
        runner.failAt(method, new Error('EADDRINUSE 0.0.0.0:443'));
      });

      const { control } = await started({ drivers: { PLC: ok('plc') } });

      expect(info(control, 'drivers.PLC')).toMatchObject({
        state: 'failed',
        lastError: `${method}: EADDRINUSE 0.0.0.0:443`,
      });
      expect(info(control, 'drivers.kv').lastError).toBeUndefined();
    },
  );

  it.each(['configure', 'start'] as const)(
    '[03 §2.3] the runner keeps why %s() failed as lastError',
    async (method) => {
      const { spawn } = await hosted(new TestControl());
      const runner = await spawn('module-ok', 'driver', 'ext1');
      const changes: string[] = [];
      runner.onStateChange(() => changes.push(runner.state));
      const moduleConfig = { name: 'ext1', port: 502, failAt: method, failCount: 1 };
      const bringUp = async (): Promise<void> => {
        await runner.configure(moduleConfig);
        await runner.start();
      };

      await expect(bringUp()).rejects.toThrow();

      expect(runner.lastError).toMatch(new RegExp(`^${method}: .*mock ${method} failure`));
      expect(changes.at(-1)).toBe('failed');
      if (method === 'configure') await runner.configure(moduleConfig);
      await runner.start();
      expect(runner.lastError).toBeUndefined();
      expect(changes.at(-1)).toBe('running');
    },
  );

  it('[03 §2.2] the runner reports a crash through onStateChange', async () => {
    const { spawn } = await hosted(new TestControl());
    const runner = await spawn('module-ok', 'driver', 'ext1');
    await runner.configure({ name: 'ext1', port: 502 });
    await runner.start();
    const changes: string[] = [];
    runner.onStateChange(() => changes.push(runner.state));

    handles.at(-1)?.crash(new Error('boom'));

    await vi.waitFor(() => {
      expect(changes).toEqual(['failed']);
    });
    expect(runner.lastError).toMatch(/boom/);
  });

  it.each(['pid', 'threadId'] as const)(
    '[03 §2.3] an instance whose runner has a %s shows it',
    async (member) => {
      const { control } = await started({ drivers: { PLC: ok('plc') } });

      fake.runner('driver', 'PLC').set({ [member]: 4711 });

      expect(info(control, 'drivers.PLC')).toMatchObject({ [member]: 4711 });
      expect(info(control, 'drivers.kv')).not.toHaveProperty(member);
    },
  );

  it.each(
    (['pid', 'threadId'] as const).flatMap((member) =>
      (['crashed', 'stopped'] as const).map((end) => ({ member, end })),
    ),
  )('[03 §2.3] a $end instance has no $member', async ({ member, end }) => {
    const { spawn } = await hosted(new TestControl());
    const runner = await spawn('module-ok', 'driver', 'ext1');
    const handle = handles.at(-1);
    if (handle === undefined) throw new Error('nothing was hosted');
    Object.assign(handle, { [member]: 4711 });
    await runner.configure({ name: 'ext1', port: 502 });
    await runner.start();
    expect(runner[member]).toBe(4711);

    if (end === 'crashed') handle.crash();
    else await runner.stop();

    await vi.waitFor(() => {
      expect(runner.state).toBe(end === 'crashed' ? 'failed' : 'stopped');
    });
    expect(runner[member]).toBeUndefined();
  });

  it('[03 §2.2] onChange fires on a runner state change, a crash too; since follows', async () => {
    const { control } = await started({ drivers: { PLC: ok('plc') } });
    const seen = pushed(control);
    calendar.set('2026-01-02T00:00:00Z');

    fake.runner('driver', 'PLC').set({ state: 'failed', lastError: 'instance lost (crashed)' });

    await vi.waitFor(() => {
      const plc = seen.at(-1)?.instances.find(({ key }) => key === 'drivers.PLC');
      expect(plc).toMatchObject({
        state: 'failed',
        lastError: 'instance lost (crashed)',
        since: new Date('2026-01-02T00:00:00Z'),
      });
    });
    expect(info(control, 'drivers.kv').since).toEqual(new Date('2026-01-01T00:00:00Z'));
  });
});

describe('reload', () => {
  const BEFORE = {
    main: DYNAMIC,
    drivers: { PLC: ok('plc'), EXT: ok('ext') },
    apis: { ws: ok('ws', { drivers: ['*'] }) },
  };
  /** PLC is changed, EXT removed, NEW added, ws relinked. */
  const AFTER = {
    ...BEFORE,
    drivers: { PLC: ok('plc', { marker: 'b' }), NEW: ok('new') },
  };

  /** Reloads `BEFORE` to `AFTER` by `run`, stopping at each phase. */
  async function phases(run: 'control' | 'daemon'): Promise<void> {
    const { daemon, control } = await started(BEFORE, { revision: 3 });
    const prepare = hold('driver', 'PLC', 'prepareReload');
    const commit = hold('driver', 'PLC', 'commitReload');
    scripts.set('driver NEW', (runner) => {
      runner.failAt('start', new Error('ECONNREFUSED nas:1883'));
    });
    const seen = pushed(control);
    const phasesSeen = () => [
      ...new Set(seen.flatMap(({ config }) => (config.reload ? [config.reload.phase] : []))),
    ];
    await writeStatic(AFTER);
    await writeDynamic({ revision: 4 });

    const done: Promise<unknown> = run === 'control' ? control.reload() : daemon.reload();

    await phase(control, 'prepare');
    expect(reloadOf(control)?.revision).toBe(4);
    prepare();
    await phase(control, 'commit');
    commit();
    await phase(control, 'done');
    await done;
    expect(phasesSeen()).toEqual(['prepare', 'commit', 'done']);
    expect(reloadOf(control)).toEqual({
      revision: 4,
      phase: 'done',
      results: {
        'drivers.PLC': 'ok',
        'drivers.EXT': 'ok',
        'drivers.NEW': 'failed',
        'apis.ws': 'ok',
      },
    });
    expect(info(control, 'drivers.NEW')).toMatchObject({
      state: 'failed',
      lastError: 'start: ECONNREFUSED nas:1883',
    });
    expect(control.snapshot().config.revision).toBe(4);
  }

  it('[03 §2.2] onChange fires on reload progress: prepare, commit, done', async () => {
    await phases('control');
  });

  it('[03 §2.2] a reload by Daemon.reload shows the same progress', async () => {
    await phases('daemon');
  });

  it('[03 §3.2] results has ok or failed per instance of the plan', async () => {
    const { control } = await started(BEFORE, { revision: 1 });
    fake.runner('driver', 'PLC').failAt('commitReload');
    await writeStatic(AFTER);

    await control.reload();

    await phase(control, 'done');
    expect(reloadOf(control)?.results).toEqual({
      'drivers.PLC': 'failed',
      'drivers.EXT': 'ok',
      'drivers.NEW': 'ok',
      'apis.ws': 'ok',
    });
  });

  it('[03 §2.4] a rejected reload is phase `rejected`, its issues in config.issues, no restart', async () => {
    const { control } = await started(BEFORE, { revision: 1 });
    const from = fake.calls.length;
    await writeStatic({ drivers: { PLC: { type: 'module-ok' } } });

    await control.reload();

    await phase(control, 'rejected');
    expect(control.snapshot().config.issues).toContainEqual(
      expect.objectContaining({ path: ['drivers', 'PLC', 'name'] }),
    );
    expect(callsFrom(from)).toEqual([]);
    expect(exits).toEqual([]);
  });

  it('[03 §2.4] a reload that adds an invalid dynamic entry is `rejected`, nothing touched', async () => {
    const { control } = await started(BEFORE, { revision: 1 });
    const from = fake.calls.length;
    await writeDynamic({ revision: 2, drivers: { BAD: { type: 'module-ok' } } });

    await control.reload();

    await phase(control, 'rejected');
    expect(control.snapshot().config.issues).toContainEqual(
      expect.objectContaining({ path: ['drivers', 'BAD', 'name'] }),
    );
    expect(callsFrom(from)).toEqual([]);
  });

  /** `drivers.BAD` is left out: it has no `name`. */
  const BAD: Dynamic = { revision: 1, drivers: { BAD: { type: 'module-ok' } } };
  const issueAt = (path: readonly string[]): unknown => expect.objectContaining({ path });
  const breakStatic = () => writeFile(join(configDir, 'config.yaml'), 'drivers: {\n');

  /** Reloads and waits for the rejection with `issue`; returns the issues shown then. */
  async function rejectedIssues(control: MainControl, issue: readonly string[]) {
    await control.reload();
    await vi.waitFor(() => {
      expect(reloadOf(control)?.phase).toBe('rejected');
      expect(control.snapshot().config.issues).toContainEqual(issueAt(issue));
    });
    return control.snapshot().config.issues;
  }

  it('[02 §7] a rejected reload keeps the issues of a left-out entry', async () => {
    const { control } = await started({ main: DYNAMIC }, BAD);
    await breakStatic();

    const issues = await rejectedIssues(control, ['static']);

    expect(issues).toContainEqual(issueAt(['drivers', 'BAD', 'name']));
    expect(control.snapshot().config.drivers['BAD']).toMatchObject({ state: 'left-out' });
  });

  it('[02 §7] a rejected reload shows an issue of a left-out entry once', async () => {
    const { control } = await started({ main: DYNAMIC }, BAD);
    await writeDynamic({ revision: 2, drivers: { ...BAD.drivers, NEW: { type: 'module-ok' } } });

    const issues = await rejectedIssues(control, ['drivers', 'NEW', 'name']);

    const ofBad = issues.filter(({ path }) => path[1] === 'BAD');
    expect(ofBad).toEqual([issueAt(['drivers', 'BAD', 'name'])]);
  });

  it('[02 §7] a second rejected reload drops the issues of the first one', async () => {
    const { control } = await started({ main: DYNAMIC }, BAD);
    await breakStatic();
    await rejectedIssues(control, ['static']);
    await writeStatic({ main: DYNAMIC, drivers: { PLC: { type: 'module-ok' } } });

    const issues = await rejectedIssues(control, ['drivers', 'PLC', 'name']);

    expect(issues).not.toContainEqual(issueAt(['static']));
    expect(issues).toContainEqual(issueAt(['drivers', 'BAD', 'name']));
  });

  it('[02 §7.1] a rejected reload keeps `restart-needed`', async () => {
    const { daemon, control } = await started({});
    await writeStatic({ main: DYNAMIC });
    expect(await daemon.reload()).toMatchObject({ ok: true });
    await breakStatic();

    const issues = await rejectedIssues(control, ['static']);

    expect(issues).toContainEqual(
      expect.objectContaining({ path: ['main', 'dynamicConfig'], rule: 'restart-needed' }),
    );
  });

  it('[03 §2.4] a reload that fails after its answer is logged, nothing touched', async () => {
    await installTouchy();
    const { control } = await started({ drivers: { T: { type: 'module-touchy' } } });
    const from = fake.calls.length;

    await expect(control.reload()).resolves.toBeUndefined();

    await vi.waitFor(() => {
      expect(stdout).toContain('reload failed');
    });
    expect(callsFrom(from)).toEqual([]);
    expect(info(control, 'drivers.T').state).toBe('running');
  });

  it('[03 §2.4] reload() resolves before the first prepare', async () => {
    const { control } = await started(BEFORE, { revision: 1 });
    const release = hold('driver', 'PLC', 'prepareReload');
    const from = fake.calls.length;
    await writeStatic(AFTER);

    const atAnswer = await control.reload().then(() => callsFrom(from));

    expect(atAnswer).toEqual([]);
    await phase(control, 'prepare');
    release();
    await phase(control, 'done');
  });
});

describe('restart', () => {
  const CONFIG = {
    drivers: { PLC: ok('plc'), EXT: ok('ext', { peers: ['PLC'] }) },
    apis: { ws: ok('ws', { drivers: ['PLC'] }) },
  };

  it('[03 §2.4] restart stops and starts that one instance; the others are untouched', async () => {
    const { control } = await started(CONFIG);
    const from = fake.calls.length;

    await control.restart('drivers.PLC');

    await vi.waitFor(() => {
      expect(methodsOf('driver', 'PLC', from).at(-1)).toBe('start');
    });
    expect(methodsOf('driver', 'PLC', from)).toContain('stop');
    expect(callsFrom(from).filter((call) => !call.endsWith(' driver PLC'))).toEqual([]);
    await vi.waitFor(() => {
      expect(info(control, 'drivers.PLC').state).toBe('running');
    });
  });

  it('[02 §7] restart of a failed instance starts it again', async () => {
    const { control } = await started(CONFIG);
    fake.runner('driver', 'PLC').set({ state: 'failed', lastError: 'instance lost (crashed)' });
    const from = fake.calls.length;

    await control.restart('drivers.PLC');

    await vi.waitFor(() => {
      expect(info(control, 'drivers.PLC').state).toBe('running');
    });
    expect(info(control, 'drivers.PLC').lastError).toBeUndefined();
    expect(methodsOf('driver', 'PLC', from)).toContain('start');
  });

  it('[02 §7.1] a restart whose start() fails resolves and shows failed', async () => {
    const { control } = await started(CONFIG);
    const fail = (runner: FakeRunner): void => {
      runner.failAt('start', new Error('EADDRINUSE'));
    };
    // the restart may keep the runner or spawn another
    scripts.set('driver PLC', fail);
    fail(fake.runner('driver', 'PLC'));

    await control.restart('drivers.PLC');

    await vi.waitFor(() => {
      expect(info(control, 'drivers.PLC')).toMatchObject({
        state: 'failed',
        lastError: 'start: EADDRINUSE',
      });
    });
  });

  it('[03 §2.4] restart drivers.main is rejected, nothing is stopped', async () => {
    const { control } = await started(CONFIG);
    const from = fake.calls.length;

    await expect(control.restart('drivers.main')).rejects.toThrow();

    expect(callsFrom(from)).toEqual([]);
  });

  it('[03 §2.4] restart of an unknown or left-out key is rejected', async () => {
    const { control } = await started(
      { main: DYNAMIC },
      { revision: 1, drivers: { BAD: { type: 'module-ok' } } },
    );
    const from = fake.calls.length;

    for (const key of ['drivers.NOPE', 'apis.kv', 'drivers.BAD'] as const) {
      await expect(control.restart(key)).rejects.toThrow();
    }

    expect(callsFrom(from)).toEqual([]);
  });
});

describe('restart while the daemon stops', () => {
  it('[02 §8] restart is rejected and starts nothing once the daemon is stopping', async () => {
    const { daemon, control } = await started({ drivers: { PLC: ok('plc') } });
    const release = hold('driver', 'PLC', 'stop');
    const from = fake.calls.length;

    const stopping = daemon.stop();

    await expect(control.restart('drivers.PLC')).rejects.toThrow();
    release();
    await stopping;
    expect(callsFrom(from).filter((call) => !call.startsWith('stop '))).toEqual([]);
  });
});

describe('restartDaemon', () => {
  const CONFIG = {
    drivers: { PLC: ok('plc') },
    apis: { ws: ok('ws', { drivers: ['PLC'] }) },
  };

  it('[02 §8] restartDaemon() resolves before any instance is stopped', async () => {
    const { control } = await started(CONFIG);
    const release = hold('api', 'ws', 'stop');
    const from = fake.calls.length;

    const atAnswer = await control.restartDaemon().then(() => callsFrom(from));

    expect(atAnswer).toEqual([]);
    expect(exits).toEqual([]);
    release();
    await vi.waitFor(() => {
      expect(exits).toHaveLength(1);
    });
  });

  it('[02 §8] a restartDaemon that fails after its answer is logged', async () => {
    await writeStatic(CONFIG);
    const { control } = await boot({}, () => {
      throw new Error('exit refused');
    });

    await expect(control.restartDaemon()).resolves.toBeUndefined();

    await vi.waitFor(() => {
      expect(stdout).toContain('restartDaemon failed');
    });
  });

  it('[02 §8] restartDaemon stops apis, drivers, `kv` last, and exits', async () => {
    const { control } = await started(CONFIG);
    const api = hold('api', 'ws', 'stop');
    const driver = hold('driver', 'PLC', 'stop');
    const from = fake.calls.length;

    await control.restartDaemon();

    const stops = (...of: string[]) => of.map((name) => `stop ${name}`);
    await vi.waitFor(() => {
      expect(callsFrom(from)).toEqual(stops('api ws'));
    });
    api();
    // `PLC` and `main` stop in either order
    await vi.waitFor(() => {
      expect(callsFrom(from).sort()).toEqual(stops('api ws', 'driver PLC', 'driver main'));
    });
    expect(exits).toEqual([]);
    driver();
    await vi.waitFor(() => {
      expect(exits).toEqual([from + 4]);
    });
    expect(callsFrom(from).at(-1)).toBe('stop driver kv');
  });
});
