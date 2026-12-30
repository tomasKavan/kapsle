import { readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { setImmediate } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import {
  address,
  apiId,
  assembleManifest,
  createPluginRegistry,
  driverId,
  millis,
  tail,
  type DriverId,
  type InstanceKind,
  type Manifest,
  type ModuleDescriptor,
  type Value,
} from '@kapsle/module-sdk';
import { FakeClock, FakeLogger } from '@kapsle/module-sdk/testing';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { createDispatcher, type Dispatcher } from './dispatcher.js';
import { linkSocketPath } from './link-socket-path.js';
import type { LogMessage } from './log-message.js';
import type { LogSource } from './log-sinks.js';
import { createRunnerFactory, type RunnerFactory } from './runner-factory.js';
import { FakeLinkNet } from './testing/fake-link-net.js';
import { FakeWorkerHandle } from './testing/fake-worker-handle.js';

const MODULES = fileURLToPath(new URL('../tests/fixtures/modules/', import.meta.url));
const RUNTIME_DIR = '/run/kapsle';
const STATE_DIR = '/srv/kapsle-state';
const CONFIG_DIR = '/etc/kapsle-config';
const EXT1 = driverId('ext1');
const SOCKET = linkSocketPath(RUNTIME_DIR, EXT1);

let manifest: Manifest;
let descriptor: ModuleDescriptor<unknown>;

beforeAll(async () => {
  ({ manifest } = await assembleManifest({
    roots: [{ source: 'builtin', path: MODULES }],
    disabled: [],
    kapsleVersion: '1.4.0',
  }));
  const registry = createPluginRegistry(manifest, {
    driver: { driverKit: {}, modbus: {}, line: {} },
    api: { ws: {} },
  });
  descriptor = await registry.resolve<ModuleDescriptor<unknown>>('driver', 'module-ok');
});

/** One line of the mock's lifecycle log. */
interface MockEvent {
  readonly event: string;
  readonly instance: string;
  readonly config?: Value;
  readonly ctx?: Value;
  readonly id?: string;
  readonly type?: string;
  readonly links?: readonly string[];
  readonly driver?: string;
  readonly up?: boolean;
  readonly private?: boolean;
  /** The links in a `links` event, the directory in a `stateDir` or `configDir` one. */
  readonly atCreate?: Value;
  readonly now?: Value;
  readonly value?: Value;
}

let dir: string;
let net: FakeLinkNet;
let clock: FakeClock;
let log: FakeLogger;
let written: { source: LogSource; message: LogMessage }[];
let handles: FakeWorkerHandle[];
/** What each runner listens with; calling one plays a message of the instance's side. */
let receivers: ((msg: Value) => void)[];
let dispatchers: Dispatcher[];
let factory: RunnerFactory;
let spawned = 0;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'kapsle-runner-'));
  net = new FakeLinkNet({ joined: true });
  clock = new FakeClock();
  log = new FakeLogger();
  written = [];
  handles = [];
  receivers = [];
  dispatchers = [];
  factory = createRunnerFactory(
    {
      runtimeDir: RUNTIME_DIR,
      stateDir: STATE_DIR,
      configDir: CONFIG_DIR,
      clock,
      sinks: {
        log,
        write: (source, message) => {
          written.push({ source, message });
        },
      },
    },
    {
      net,
      host: () => {
        const handle = new FakeWorkerHandle({ net, clock });
        handles.push(handle);
        const onMessage = handle.onMessage.bind(handle);
        handle.onMessage = (cb) => {
          receivers.push(cb);
          onMessage(cb);
        };
        return handle;
      },
    },
  );
});

afterEach(async () => {
  for (const dispatcher of dispatchers) await dispatcher.close();
  for (const handle of handles) await handle.terminate();
  await rm(dir, { recursive: true, force: true });
});

function isMockEvent(x: unknown): x is MockEvent {
  return typeof x === 'object' && x !== null && 'event' in x && 'instance' in x;
}

interface SpawnOptions {
  readonly kind?: InstanceKind;
  readonly id?: string;
  readonly links?: readonly DriverId[];
}

/** Spawns `module-ok`, by default as the driver `ext1`. */
function spawn({ kind = 'driver', id = 'ext1', links = [] }: SpawnOptions = {}) {
  const runner = factory.spawn(descriptor, kind, id, 'module-ok', 'worker_thread', links, manifest);
  const handle = handles.at(-1);
  if (handle === undefined) throw new Error('spawn asked for no host');
  spawned += 1;
  const file = join(dir, `events-${String(spawned)}`);

  const events = (): MockEvent[] => {
    let text: string;
    try {
      text = readFileSync(file, 'utf8');
    } catch {
      return [];
    }
    return text
      .split('\n')
      .filter((line) => line !== '')
      .map((line): unknown => JSON.parse(line))
      .filter(isMockEvent);
  };
  const names = () => events().map(({ event }) => event);

  return {
    runner,
    handle,
    events,
    names,
    count: (event: string) => names().filter((name) => name === event).length,
    logged: (event: string) =>
      vi.waitFor(() => {
        expect(names()).toContain(event);
      }),
    configure: (knobs: Record<string, Value> = {}) =>
      runner.configure(descriptor.config.codec.decode({ name: 'a', events: file, ...knobs })),
    /** A config of this instance, for a reload. */
    decoded: (knobs: Record<string, Value> = {}) =>
      descriptor.config.codec.decode({ name: 'a', events: file, ...knobs }),
  };
}

async function running(options?: SpawnOptions, knobs?: Record<string, Value>) {
  const instance = spawn(options);
  await instance.configure(knobs);
  await instance.runner.start();
  return instance;
}

/** How `promise` stands. */
function watch(promise: Promise<unknown>): () => 'pending' | 'resolved' | 'rejected' {
  let state: 'pending' | 'resolved' | 'rejected' = 'pending';
  promise.then(
    () => {
      state = 'resolved';
    },
    () => {
      state = 'rejected';
    },
  );
  return () => state;
}

/** Makes a call and returns once its message has left the runner. */
async function posted(handle: FakeWorkerHandle, call: () => Promise<void>) {
  const before = handle.sent.length;
  const promise = call();
  const state = watch(promise);
  await vi.waitFor(() => {
    expect(handle.sent.length).toBeGreaterThan(before);
  });
  await setImmediate();
  return { promise, state };
}

/** A dependent of `ext1`, in the test's own hands. */
async function dependent() {
  const dispatcher = await createDispatcher(
    {
      instanceId: apiId('probe'),
      instanceType: 'api',
      runtimeDir: RUNTIME_DIR,
      links: [EXT1],
      clock,
      log: new FakeLogger(),
    },
    { net },
  );
  dispatchers.push(dispatcher);
  const up = () => dispatcher.messaging.links().some((link) => link.up);
  /** Moves the clock until the link is `wanted`, past the retry delays. */
  const becomes = (wanted: boolean) =>
    vi.waitFor(async () => {
      await clock.advance(millis(100));
      expect(up()).toBe(wanted);
    });
  return { messaging: dispatcher.messaging, up, becomes };
}

const listens = () => net.calls.filter(({ kind, path }) => kind === 'listen' && path === SOCKET);
const entries = (level: string) => log.entries.filter((entry) => entry.level === level);

describe('Runner: lifecycle', () => {
  it('[02 §8] the runner carries kind, id and placement from spawn', () => {
    const { runner } = spawn({ kind: 'api', id: 'ws' });

    expect(runner).toMatchObject({ kind: 'api', id: 'ws', placement: 'worker_thread' });
  });

  it('[02 §8] state: not-started, not-started after configure, running, stopped', async () => {
    const { runner, configure } = spawn();
    expect(runner.state).toBe('not-started');
    await configure();
    expect(runner.state).toBe('not-started');
    await runner.start();
    expect(runner.state).toBe('running');
    await runner.stop();
    expect(runner.state).toBe('stopped');
  });

  it('[02 §10.6] configure() and start() are two calls, in that order', async () => {
    const { runner, configure, names } = spawn();

    await configure();
    expect(names()).toEqual(['configure', 'configure:done']);
    await runner.start();
    expect(names()).toEqual(['configure', 'configure:done', 'start', 'start:done']);
  });

  it('[02 §10.6] a rejected configure rejects configure(), state failed', async () => {
    const { runner, configure } = spawn();

    await expect(configure({ failAt: 'configure' })).rejects.toThrow('mock configure failure');
    expect(runner.state).toBe('failed');
  });

  it('[02 §10.6] a rejected start rejects start(), state failed', async () => {
    const { runner, configure } = spawn();
    await configure({ failAt: 'start' });

    await expect(runner.start()).rejects.toThrow('mock start failure');
    expect(runner.state).toBe('failed');
  });

  it('[02 §10.6] start() while running is a no-op', async () => {
    const { runner, count } = await running();

    await runner.start();

    expect(count('start')).toBe(1);
    expect(runner.state).toBe('running');
  });

  it('[02 §10.6] a second stop() does not call instance.stop() again', async () => {
    const { runner, count } = await running();

    await runner.stop();
    await runner.stop();

    expect(count('stop')).toBe(1);
    expect(runner.state).toBe('stopped');
  });

  it('[02 §8] stop() runs drain, then stop', async () => {
    const { runner, names } = await running();

    await runner.stop();

    expect(names().slice(-4)).toEqual(['drain', 'drain:done', 'stop', 'stop:done']);
  });

  it('[02 §8] stop() while stopping resolves; instance.stop() runs once', async () => {
    const { runner, configure, logged, count } = spawn();
    const configured = configure({ delayMs: 1_000 });
    await logged('configure');
    await clock.advance(millis(1_000));
    await configured;
    const started = runner.start();
    await logged('start');
    await clock.advance(millis(1_000));
    await started;

    const first = runner.stop();
    await logged('drain');
    expect(runner.state).toBe('stopping');
    await runner.stop();
    await clock.advance(millis(1_000));
    await logged('stop');
    await clock.advance(millis(1_000));
    await first;

    expect(count('stop')).toBe(1);
  });

  it('[02 §8] a retried start() uses the same instance', async () => {
    const { runner, configure, events, count } = spawn();
    await configure({ failAt: 'start', failCount: 1 });
    await expect(runner.start()).rejects.toThrow();

    await runner.start();

    expect(runner.state).toBe('running');
    expect(count('start')).toBe(2);
    expect(new Set(events().map(({ instance }) => instance)).size).toBe(1);
  });

  it.each(['configure', 'start'] as const)(
    '[02 §8] after a failed %s the thread stays; stop() still works',
    async (method) => {
      const { runner, handle, configure, count } = spawn();
      const call = async () => {
        await configure({ failAt: method });
        await runner.start();
      };
      await expect(call()).rejects.toThrow();
      expect(handle.terminated).toBe(false);

      await runner.stop();

      expect(count('stop')).toBe(1);
      expect(runner.state).toBe('stopped');
    },
  );

  it('[02 §8] the config crosses at configure, not spawn, as plain data and is decoded', async () => {
    const { handle, configure, events } = spawn();
    const atSpawn = handle.sent.length;

    await configure({ name: 'Kotelna', key: 'AQID' });

    expect(events()[0]?.config).toEqual({ name: 'Kotelna', port: 502, key: [1, 2, 3] });
    const later = handle.sent.slice(atSpawn);
    // plain data: the bytes of `key` cross as the body has them
    expect(JSON.stringify(later)).toContain('"key":"AQID"');
    expect(JSON.stringify(handle.sent.slice(0, atSpawn))).not.toContain('Kotelna');
  });
});

describe('Runner: calls out of order', () => {
  it.each(['configure', 'start'] as const)(
    '[02 §8] stop() during a running %s(): resolves, stopped; the call settles',
    async (method) => {
      const { runner, handle, configure, logged, count } = spawn();
      const knobs = { delayMs: 1_000 };
      if (method === 'start') {
        const configured = configure(knobs);
        await logged('configure');
        await clock.advance(millis(1_000));
        await configured;
      }
      const outcome = watch(method === 'configure' ? configure(knobs) : runner.start());
      await logged(method);

      const stopped = runner.stop();
      // the delay of the mock holds drain and stop too
      await logged('drain');
      await clock.advance(millis(1_000));
      await logged('stop');
      await clock.advance(millis(1_000));

      await expect(stopped).resolves.toBeUndefined();
      await vi.waitFor(() => {
        expect(outcome()).not.toBe('pending');
      });
      expect(runner.state).toBe('stopped');
      expect(handle.terminated).toBe(true);
      expect(count('stop')).toBe(1);
    },
  );

  it.each(['configure', 'start'] as const)(
    '[02 §8] %s() after stop() rejects; the instance is not called, stopped',
    async (method) => {
      const { runner, configure, names } = await running();
      await runner.stop();
      const before = names();

      await expect(method === 'configure' ? configure() : runner.start()).rejects.toThrow();

      expect(names()).toEqual(before);
      expect(runner.state).toBe('stopped');
    },
  );

  it('[02 §8] start() before configure() rejects; instance.start() is not called', async () => {
    const { runner, configure, count } = spawn();

    await expect(runner.start()).rejects.toThrow();
    expect(count('start')).toBe(0);

    await configure();
    await runner.start();
    expect(runner.state).toBe('running');
  });

  it.each(['rejected', 'overran'] as const)(
    '[02 §7] start() after configure() %s: rejects, failed, links closed; a retry works',
    async (how) => {
      const { runner, configure, logged, count } = spawn();
      const probe = await dependent();
      if (how === 'rejected') {
        await expect(configure({ failAt: 'configure' })).rejects.toThrow();
      } else {
        const outcome = watch(configure({ delayMs: 31_000 }));
        await logged('configure');
        await clock.advance(millis(30_000));
        await vi.waitFor(() => {
          expect(outcome()).toBe('rejected');
        });
        // the instance finishes its configure() late, which does not count
        await clock.advance(millis(1_000));
        await logged('configure:done');
      }
      await probe.becomes(false);
      const before = listens().length;

      const started = watch(runner.start());

      await vi.waitFor(() => {
        expect(started()).toBe('rejected');
      });
      expect(count('start')).toBe(0);
      expect(runner.state).toBe('failed');
      expect(listens()).toHaveLength(before);
      expect(probe.up()).toBe(false);

      await configure();
      await runner.start();
      expect(runner.state).toBe('running');
      expect(count('start')).toBe(1);
      await probe.becomes(true);
    },
  );

  it('[02 §7] start() after a config that does not decode rejects, failed, links closed', async () => {
    const { runner, handle } = spawn();
    const probe = await dependent();
    const valid = descriptor.config.codec.decode({ name: 'a' });
    const atSpawn = handle.sent.length;
    // a number is no name, so the decode inside the bootstrap throws
    await expect(runner.configure(Object.assign({}, valid, { name: 5 }))).rejects.toThrow();
    // the body did reach the bootstrap
    expect(handle.sent.length).toBeGreaterThan(atSpawn);
    await probe.becomes(false);
    const before = listens().length;

    await expect(runner.start()).rejects.toThrow();

    expect(runner.state).toBe('failed');
    expect(listens()).toHaveLength(before);
    expect(probe.up()).toBe(false);
  });

  it('[02 §8] an unknown message of an instance is logged and ignored', async () => {
    const { runner } = await running();
    const before = log.entries.length;

    receivers.at(-1)?.({ op: 'no-such-op' });

    expect(log.entries).toHaveLength(before + 1);
    expect(runner.state).toBe('running');
    await runner.stop();
    expect(runner.state).toBe('stopped');
  });
});

describe('Runner: time limits', () => {
  it('[02 §8] configure() over 30 s rejects, failed; not before 30 s', async () => {
    const { runner, handle, configure } = spawn();
    handle.hang('configure');
    const { promise, state } = await posted(handle, () => configure());

    await clock.advance(millis(29_999));
    expect(state()).toBe('pending');
    await clock.advance(millis(1));

    await expect(promise).rejects.toThrow();
    expect(runner.state).toBe('failed');
  });

  it('[02 §8] start() over 30 s rejects, failed; not before 30 s', async () => {
    const { runner, handle, configure } = spawn();
    await configure();
    handle.hang('start');
    const { promise, state } = await posted(handle, () => runner.start());

    await clock.advance(millis(29_999));
    expect(state()).toBe('pending');
    await clock.advance(millis(1));

    await expect(promise).rejects.toThrow();
    expect(runner.state).toBe('failed');
  });

  it('[02 §8] drain and stop have 3 s each: both just under 3 s end without a warn', async () => {
    const { runner, configure, logged, count } = spawn();
    const configured = configure({ delayMs: 2_999 });
    await logged('configure');
    await clock.advance(millis(2_999));
    await configured;
    const started = runner.start();
    await logged('start');
    await clock.advance(millis(2_999));
    await started;

    const stopped = runner.stop();
    await logged('drain');
    await clock.advance(millis(2_999));
    await logged('stop');
    await clock.advance(millis(2_999));
    await stopped;

    expect(count('stop:done')).toBe(1);
    expect(runner.state).toBe('stopped');
    expect(entries('warn')).toEqual([]);
  });

  it.each(['drain', 'stop'] as const)(
    '[02 §10.6] a hung %s(): stop() resolves, stopped, one warn, terminated',
    async (method) => {
      const { runner, handle, count } = await running();
      handle.hang(method);
      const { promise, state } = await posted(handle, () => runner.stop());

      await clock.advance(millis(2_999));
      expect(state()).toBe('pending');
      expect(handle.terminated).toBe(false);
      await clock.advance(millis(1));
      await promise;

      expect(runner.state).toBe('stopped');
      expect(handle.terminated).toBe(true);
      expect(entries('warn')).toMatchObject([{ fields: { instanceId: 'ext1' } }]);
      // after a hung drain(), instance.stop() is not called; a hung stop() logs nothing here
      expect(count('stop')).toBe(0);
    },
  );
});

describe('Runner: context and links', () => {
  it('[02 §10.6] a driver and an api with one id: each bootstrap gets its own kind', async () => {
    const driver = spawn({ kind: 'driver', id: 'ws' });
    const api = spawn({ kind: 'api', id: 'ws' });

    await driver.configure();
    await api.configure();

    expect(driver.handle.sent[0]).toMatchObject({ kind: 'driver', type: 'module-ok', id: 'ws' });
    expect(api.handle.sent[0]).toMatchObject({ kind: 'api', type: 'module-ok', id: 'ws' });
    const path = linkSocketPath(RUNTIME_DIR, driverId('ws'));
    expect(net.calls.filter((call) => call.kind === 'listen')).toEqual([{ kind: 'listen', path }]);
  });

  it('[05 §10] ctx has log, clock, calendar, messaging, plugins and reportFatal', async () => {
    const { configure, events } = spawn();

    await configure();

    expect(events()[0]?.ctx).toEqual({
      log: 'function',
      clock: 'number',
      calendar: true,
      messaging: 'function',
      plugins: { en: 'Module OK' },
      reportFatal: 'function',
    });
  });

  it.each([
    ['a driver', 'driver', 'ext1'],
    ['an api', 'api', 'ws'],
  ] as const)("[05 §10] %s's ctx.id is its key, ctx.type its type", async (_, kind, id) => {
    const { configure, events } = spawn({ kind, id });

    await configure({ identity: true });

    expect(events().filter(({ event }) => event === 'identity')).toMatchObject([
      { id, type: 'module-ok' },
    ]);
  });

  it('[05 §10] createInstance runs once; the instance keeps its ctx over a retry', async () => {
    const { configure, events } = spawn();
    await expect(configure({ failAt: 'configure', failCount: 1 })).rejects.toThrow();
    const probe = await dependent();

    await configure({ failAt: 'configure', failCount: 1 });

    expect(new Set(events().map(({ instance }) => instance)).size).toBe(1);
    // the handle the instance got from createInstance is the one that listens again
    await probe.becomes(true);
    await expect(probe.messaging.get(address(EXT1, tail('info')))).resolves.toMatchObject({
      ok: true,
      body: { instance: events()[0]?.instance },
    });
  });

  it('[05 §10] a driver listens before configure() resolves; an api does not listen', async () => {
    const driver = spawn();
    const configured = driver.configure({ delayMs: 1_000 });
    await driver.logged('configure');
    expect(listens()).toHaveLength(1);
    await clock.advance(millis(1_000));
    await configured;

    await spawn({ kind: 'api', id: 'ws' }).configure();

    expect(net.calls.filter((call) => call.kind === 'listen')).toHaveLength(1);
  });

  it('[05 §10] the links given to spawn are connected', async () => {
    await running();

    await running({ kind: 'api', id: 'ws', links: [EXT1] });

    await vi.waitFor(async () => {
      await clock.advance(millis(100));
      expect(net.links.filter((link) => link.path === SOCKET)).toHaveLength(1);
    });
  });

  it('[05 §10] ctx.log reaches the log of main with the id of the instance', async () => {
    const { configure } = spawn();

    await configure({ name: 'Kotelna' });

    await vi.waitFor(() => {
      expect(written.filter(({ message }) => message.msg === 'mock configure')).toMatchObject([
        {
          source: { instanceId: 'ext1', placement: 'worker_thread' },
          message: { level: 'info', fields: { name: 'Kotelna' } },
        },
      ]);
    });
  });

  it('[05 §10] ctx.log carries the error of a line to the log of main', async () => {
    const { configure } = spawn();

    await expect(configure({ failAt: 'configure' })).rejects.toThrow();

    await vi.waitFor(() => {
      expect(written.filter(({ message }) => message.level === 'error')).toMatchObject([
        {
          source: { instanceId: 'ext1' },
          message: { msg: 'mock failed', err: { message: 'mock configure failure' } },
        },
      ]);
    });
  });

  it('[04 §6.2] a plugin of a kind with `keptOutside: true` resolves in a worker', async () => {
    const type = 'module-outside';
    const outside = await createPluginRegistry(manifest, { driver: {}, api: {} }).resolve<
      ModuleDescriptor<unknown>
    >('driver', type);
    const runner = factory.spawn(outside, 'driver', 'ext1', type, 'worker_thread', [], manifest);

    await runner.configure(outside.config.codec.decode({}));

    await vi.waitFor(() => {
      expect(written.filter(({ message }) => message.msg === 'resolved')).toMatchObject([
        { source: { instanceId: 'ext1' }, message: { fields: { label: 'Outside part' } } },
      ]);
    });
  });

  it.each(['configure', 'start'] as const)(
    '[05 §12] an overrun %s() of a driver stops listening',
    async (method) => {
      const { runner, handle, configure } = spawn();
      if (method === 'start') await configure();
      handle.hang(method);
      const { promise } = await posted(handle, () =>
        method === 'configure' ? configure() : runner.start(),
      );
      const probe = await dependent();
      await probe.becomes(true);

      await clock.advance(millis(30_000));

      await expect(promise).rejects.toThrow();
      await probe.becomes(false);
      await expect(probe.messaging.get(address(EXT1, tail('info')))).resolves.toMatchObject({
        ok: false,
        error: { kind: 'link-down' },
      });
    },
  );

  it.each(['configure', 'start'] as const)(
    '[05 §12] an overrun %s() closes the links of the instance',
    async (method) => {
      await running();
      const api = spawn({ kind: 'api', id: 'ws', links: [EXT1] });
      if (method === 'start') await api.configure();
      api.handle.hang(method);
      const { promise } = await posted(api.handle, () =>
        method === 'configure' ? api.configure() : api.runner.start(),
      );
      const open = () => net.links.filter((link) => !link.connecting.closed);
      await vi.waitFor(async () => {
        await clock.advance(millis(100));
        expect(open()).toHaveLength(1);
      });

      await clock.advance(millis(30_000));

      await expect(promise).rejects.toThrow();
      await vi.waitFor(() => {
        expect(open()).toHaveLength(0);
      });
    },
  );

  it.each(['configure', 'start'] as const)(
    '[05 §12] a failed %s of a driver stops listening; a retry listens again',
    async (method) => {
      const { runner, configure } = spawn();
      const knobs = { failAt: method, failCount: 1 };
      const probe = await dependent();
      const call = async () => {
        await configure(knobs);
        await runner.start();
      };

      await expect(call()).rejects.toThrow();
      await probe.becomes(false);
      const before = listens().length;
      await expect(probe.messaging.get(address(EXT1, tail('info')))).resolves.toMatchObject({
        ok: false,
        error: { kind: 'link-down' },
      });

      if (method === 'configure') await configure(knobs);
      await runner.start();

      expect(listens()).toHaveLength(before + 1);
      await probe.becomes(true);
    },
  );

  it.each(['configure', 'start'] as const)(
    '[05 §12] a failed %s closes the links of the instance; a retry opens them again',
    async (method) => {
      await running();
      const api = spawn({ kind: 'api', id: 'ws', links: [EXT1] });
      const knobs = { failAt: method, failCount: 1, delayMs: 1_000 };
      const open = () => net.links.filter((link) => !link.connecting.closed);
      const call = async () => {
        const configured = api.configure(knobs);
        watch(configured);
        await api.logged('configure');
        // the link is up while the instance is still configuring
        await vi.waitFor(async () => {
          await clock.advance(millis(100));
          expect(open()).toHaveLength(1);
        });
        await clock.advance(millis(1_000));
        await configured;
        const started = api.runner.start();
        watch(started);
        await api.logged('start');
        await clock.advance(millis(1_000));
        await started;
      };

      await expect(call()).rejects.toThrow();
      await vi.waitFor(() => {
        expect(open()).toHaveLength(0);
      });

      const retry = async () => {
        if (method === 'configure') {
          const configured = api.configure(knobs);
          await vi.waitFor(() => {
            expect(api.count('configure')).toBe(2);
          });
          await clock.advance(millis(1_000));
          await configured;
        }
        const started = api.runner.start();
        // a failed configure() never got to start()
        await vi.waitFor(() => {
          expect(api.count('start')).toBe(method === 'start' ? 2 : 1);
        });
        await clock.advance(millis(1_000));
        await started;
        expect(api.runner.state).toBe('running');
      };
      await retry();
      await vi.waitFor(async () => {
        await clock.advance(millis(100));
        expect(open()).toHaveLength(1);
      });
    },
  );
});

describe('Runner: fatal and crash', () => {
  /** A running driver that was asked to call `ctx.reportFatal`. */
  async function fatal(hang?: 'stop') {
    const instance = await running();
    const probe = await dependent();
    await probe.becomes(true);
    if (hang !== undefined) instance.handle.hang(hang);
    void probe.messaging.call(address(EXT1, tail('fatal'))).then(() => undefined);
    return { ...instance, probe };
  }

  it('[05 §13] reportFatal: instance.stop() first, then terminated, failed', async () => {
    const { runner, handle, count, probe } = await fatal();

    await vi.waitFor(() => {
      expect(runner.state).toBe('failed');
    });

    expect(count('stop')).toBe(1);
    expect(handle.terminated).toBe(true);
    await probe.becomes(false);
    expect(entries('fatal')).toMatchObject([{ fields: { instanceId: 'ext1' } }]);
  });

  it('[05 §12] reportFatal with a hung stop(): terminated after 2 s, failed', async () => {
    const { runner, handle } = await fatal('stop');
    // let the call and reportFatal cross without moving the clock
    for (let turn = 0; turn < 50; turn += 1) await setImmediate();
    await clock.advance(millis(1_999));
    expect(handle.terminated).toBe(false);
    await clock.advance(millis(1));

    await vi.waitFor(() => {
      expect(handle.terminated).toBe(true);
      expect(runner.state).toBe('failed');
    });
  });

  it('[05 §12] a second reportFatal: instance.stop() once, one fatal log', async () => {
    const { runner, configure, logged, count } = spawn();
    const configured = configure({ delayMs: 1_000 });
    await logged('configure');
    await clock.advance(millis(1_000));
    await configured;
    const started = runner.start();
    await logged('start');
    await clock.advance(millis(1_000));
    await started;
    const probe = await dependent();
    await probe.becomes(true);
    const report = () => probe.messaging.call(address(EXT1, tail('fatal')));
    await report();
    await logged('stop');

    // the instance is still stopping and reports again
    await report();
    for (let turn = 0; turn < 50; turn += 1) await setImmediate();
    await clock.advance(millis(1_000));

    await vi.waitFor(() => {
      expect(runner.state).toBe('failed');
    });
    expect(count('stop')).toBe(1);
    expect(entries('fatal')).toHaveLength(1);
  });

  it('[05 §12] reportFatal while stopping: stop() resolves, stopped, one stop()', async () => {
    const { runner, handle, count } = await running({}, { fatalAt: 'drain' });

    await expect(runner.stop()).resolves.toBeUndefined();

    expect(runner.state).toBe('stopped');
    expect(handle.terminated).toBe(true);
    expect(count('stop')).toBe(1);
  });

  it('[05 §12] a crash during stop(): resolves, stopped, socket removed', async () => {
    const { runner, handle } = await running();
    const probe = await dependent();
    await probe.becomes(true);
    handle.hang('drain');
    const { promise } = await posted(handle, () => runner.stop());
    const calls = net.calls.length;

    handle.crash();

    await expect(promise).resolves.toBeUndefined();
    expect(runner.state).toBe('stopped');
    await vi.waitFor(() => {
      expect(net.calls.slice(calls)).toContainEqual({ kind: 'remove', path: SOCKET });
    });
    await probe.becomes(false);
  });

  it('[05 §12] a crash of a driver: failed, links closed, socket removed, one fatal log', async () => {
    const { runner, handle } = await running();
    const probe = await dependent();
    await probe.becomes(true);
    const calls = net.calls.length;

    handle.crash();

    await vi.waitFor(() => {
      expect(runner.state).toBe('failed');
      expect(net.calls.slice(calls)).toContainEqual({ kind: 'remove', path: SOCKET });
    });
    await probe.becomes(false);
    expect(entries('fatal')).toMatchObject([{ fields: { instanceId: 'ext1' } }]);
  });

  it('[05 §12] a crash of an api: failed, links closed, no socket to remove', async () => {
    await running();
    const api = await running({ kind: 'api', id: 'ws', links: [EXT1] });
    await vi.waitFor(async () => {
      await clock.advance(millis(100));
      expect(net.links).toHaveLength(1);
    });
    const calls = net.calls.length;

    api.handle.crash();

    await vi.waitFor(() => {
      expect(api.runner.state).toBe('failed');
      expect(net.links[0]?.connecting.closed).toBe(true);
    });
    expect(net.calls.slice(calls).filter((call) => call.kind === 'remove')).toEqual([]);
    expect(entries('fatal')).toMatchObject([{ fields: { instanceId: 'ws' } }]);
  });

  it.each(['configure', 'start'] as const)(
    '[05 §12] a crash during %s: the call rejects, failed',
    async (method) => {
      const { runner, handle, configure } = spawn();
      if (method === 'start') await configure();
      handle.hang(method);
      const { promise } = await posted(handle, () =>
        method === 'configure' ? configure() : runner.start(),
      );

      handle.crash();

      await expect(promise).rejects.toThrow();
      expect(runner.state).toBe('failed');
    },
  );

  it('[02 §8] stop() on a crashed runner resolves', async () => {
    const { runner, handle } = await running();
    handle.crash();
    await vi.waitFor(() => {
      expect(runner.state).toBe('failed');
    });

    await expect(runner.stop()).resolves.toBeUndefined();
  });

  it('[05 §12] the exit of a requested stop() does not mark the runner failed', async () => {
    const { runner, handle } = await running();

    await runner.stop();
    await handle.terminate();
    await setImmediate();

    expect(runner.state).toBe('stopped');
    expect(entries('fatal')).toEqual([]);
  });
});

describe('Runner: reload', () => {
  const EXT2 = driverId('ext2');
  const socketOf = (id: DriverId) => linkSocketPath(RUNTIME_DIR, id);

  /** The open connections to the socket of `id`. */
  const open = (id: DriverId) =>
    net.links.filter((link) => link.path === socketOf(id) && !link.connecting.closed);
  const connected = (id: DriverId, count: number) =>
    vi.waitFor(async () => {
      await clock.advance(millis(100));
      expect(open(id)).toHaveLength(count);
    });

  /** Two drivers, and the api `ws` linked to `links` of them. */
  async function linkedApi(links: readonly DriverId[], knobs: Record<string, Value> = {}) {
    await running();
    await running({ id: 'ext2' });
    const api = await running({ kind: 'api', id: 'ws', links }, knobs);
    for (const id of links) await connected(id, 1);
    return api;
  }

  const last = (instance: { events(): MockEvent[] }, event: string) =>
    instance.events().findLast((entry) => entry.event === event);

  it('[02 §8] prepareReload and reload: the instance prepareReload, later its reload', async () => {
    const knobs = { hooks: 'both' };
    const { runner, decoded, names, events } = await running({}, knobs);
    const before = names().length;
    const next = decoded({ ...knobs, name: 'b' });

    await runner.prepareReload(next, []);
    expect(names().slice(before)).toEqual(['prepareReload', 'prepareReload:done']);
    await runner.commitReload(next, []);

    expect(names().slice(before + 2)).toEqual(['reload', 'reload:done']);
    expect(new Set(events().map(({ instance }) => instance)).size).toBe(1);
    expect(runner.state).toBe('running');
  });

  it('[02 §8] reload only: nothing in prepare, reload in commit, on the same instance', async () => {
    const knobs = { hooks: 'reload' };
    const { runner, decoded, names, events } = await running({}, knobs);
    const before = names().length;
    const next = decoded({ ...knobs, name: 'b' });

    await runner.prepareReload(next, []);
    expect(names().slice(before)).toEqual([]);
    await runner.commitReload(next, []);

    expect(names().slice(before)).toEqual(['reload', 'reload:done']);
    expect(new Set(events().map(({ instance }) => instance)).size).toBe(1);
  });

  it('[02 §8] neither hook: drain and stop in prepare, a fresh instance in commit', async () => {
    const { runner, decoded, names, events } = await running();
    const before = names().length;
    const next = decoded({ name: 'b' });

    await runner.prepareReload(next, []);
    expect(names().slice(before)).toEqual(['drain', 'drain:done', 'stop', 'stop:done']);
    await runner.commitReload(next, []);

    expect(names().slice(before + 4)).toEqual([
      'configure',
      'configure:done',
      'start',
      'start:done',
    ]);
    expect(new Set(events().map(({ instance }) => instance)).size).toBe(2);
    expect(events().findLast(({ event }) => event === 'configure')?.config).toMatchObject({
      name: 'b',
    });
    expect(runner.state).toBe('running');
  });

  it('[02 §6] prepareReload without reload: the hook, then stopped, fresh in commit', async () => {
    const knobs = { hooks: 'prepare' };
    const instance = await running({}, knobs);
    const { runner, decoded, names, count, events } = instance;
    const before = names().length;
    const next = decoded({ ...knobs, name: 'b' });

    await runner.prepareReload(next, []);
    expect(names().slice(before)).toEqual([
      'prepareReload',
      'prepareReload:done',
      'drain',
      'drain:done',
      'stop',
      'stop:done',
    ]);
    expect(last(instance, 'prepareReload')?.config).toMatchObject({ name: 'b' });
    await runner.commitReload(next, []);

    expect(count('reload')).toBe(0);
    expect(count('configure:done')).toBe(2);
    expect(count('start:done')).toBe(2);
    expect(new Set(events().map(({ instance }) => instance)).size).toBe(2);
    expect(runner.state).toBe('running');
  });

  it('[02 §8] reload gets the decoded new config', async () => {
    const knobs = { hooks: 'reload' };
    const instance = await running({}, knobs);
    const next = instance.decoded({ ...knobs, name: 'Kotelna', key: 'AQID' });

    await instance.runner.prepareReload(next, []);
    await instance.runner.commitReload(next, []);

    // only the decoded config has the default port and the bytes
    expect(last(instance, 'reload')?.config).toEqual({
      name: 'Kotelna',
      port: 502,
      key: [1, 2, 3],
    });
  });

  it.each(['prepareReload', 'reload'] as const)(
    '[02 §8] a rejected %s: the call rejects, failed, links closed',
    async (method) => {
      const knobs = { hooks: 'both' };
      const failing = { ...knobs, failAt: method };
      const { runner, decoded } = await running({}, method === 'prepareReload' ? failing : knobs);
      const probe = await dependent();
      await probe.becomes(true);
      const next = decoded(method === 'reload' ? failing : knobs);

      const call = async () => {
        await runner.prepareReload(next, []);
        await runner.commitReload(next, []);
      };

      await expect(call()).rejects.toThrow(`mock ${method} failure`);
      expect(runner.state).toBe('failed');
      await probe.becomes(false);
    },
  );

  it.each(['prepareReload', 'reload'] as const)(
    '[02 §8] %s over 30 s rejects, failed, links closed; not before 30 s',
    async (method) => {
      const knobs = { hooks: 'both' };
      const hanging = { ...knobs, hangAt: method };
      const instance = await running({}, method === 'prepareReload' ? hanging : knobs);
      const { runner, handle, decoded, logged } = instance;
      const probe = await dependent();
      await probe.becomes(true);
      const next = decoded(method === 'reload' ? hanging : knobs);
      if (method === 'reload') await runner.prepareReload(next, []);
      const { promise, state } = await posted(handle, () =>
        method === 'reload' ? runner.commitReload(next, []) : runner.prepareReload(next, []),
      );
      await logged(method);

      await clock.advance(millis(29_999));
      expect(state()).toBe('pending');
      await clock.advance(millis(1));

      await expect(promise).rejects.toThrow();
      expect(runner.state).toBe('failed');
      await probe.becomes(false);
    },
  );

  it('[05 §13] a link diff closes exactly the removed links in prepare', async () => {
    const knobs = { hooks: 'both' };
    const api = await linkedApi([EXT1, EXT2], knobs);
    const kept = open(EXT1)[0];
    const removed = open(EXT2)[0];

    await api.runner.prepareReload(api.decoded(knobs), [EXT1]);

    await vi.waitFor(() => {
      expect(removed?.connecting.closed).toBe(true);
    });
    expect(kept?.connecting.closed).toBe(false);
    expect(last(api, 'prepareReload')).toMatchObject({ links: ['ext1'] });
  });

  it('[05 §13] and opens exactly the added links in commit, before reload()', async () => {
    const knobs = { hooks: 'both' };
    const api = await linkedApi([EXT1], knobs);
    const next = api.decoded(knobs);

    await api.runner.prepareReload(next, [EXT1, EXT2]);
    expect(last(api, 'prepareReload')).toMatchObject({ links: ['ext1'] });
    expect(open(EXT2)).toHaveLength(0);
    await api.runner.commitReload(next, [EXT1, EXT2]);

    expect(last(api, 'reload')).toMatchObject({ links: ['ext1', 'ext2'] });
    await connected(EXT2, 1);
  });

  it('[05 §13] a kept link is not closed or reopened over a reload', async () => {
    const knobs = { hooks: 'both' };
    const api = await linkedApi([EXT1], knobs);
    const kept = open(EXT1)[0];
    const next = api.decoded(knobs);

    await api.runner.prepareReload(next, [EXT1, EXT2]);
    await api.runner.commitReload(next, [EXT1, EXT2]);
    await connected(EXT2, 1);

    expect(kept?.connecting.closed).toBe(false);
    expect(net.links.filter((link) => link.path === socketOf(EXT1))).toHaveLength(1);
    // `ctx` is frozen, so `ctx.messaging` is the one object; the instance is the same too
    expect(new Set(api.events().map(({ instance }) => instance)).size).toBe(1);
  });

  it('[02 §10.7] relink: onLink fires for each link closed and opened, no reload hook', async () => {
    const api = await linkedApi([EXT1], { hooks: 'both', watchLinks: true });
    const links = () => api.events().filter(({ event }) => event === 'link');
    // the first `up` may have come before the instance asked
    const before = links().length;

    await api.runner.relink([EXT2], 'prepare');
    await vi.waitFor(() => {
      expect(links().slice(before)).toMatchObject([{ driver: 'ext1', up: false }]);
    });
    expect(open(EXT2)).toHaveLength(0);
    await api.runner.relink([EXT2], 'commit');
    await connected(EXT2, 1);

    await vi.waitFor(() => {
      expect(links().slice(before + 1)).toMatchObject([{ driver: 'ext2', up: true }]);
    });
    expect(api.count('prepareReload')).toBe(0);
    expect(api.count('reload')).toBe(0);
  });

  it('[05 §4] relink keeps the subscriptions on kept links', async () => {
    const api = await linkedApi([EXT1], { follow: 'ext1' });
    const values = () => api.events().filter(({ event }) => event === 'value');
    await vi.waitFor(async () => {
      await clock.advance(millis(100));
      expect(values()).toHaveLength(1);
    });

    await api.runner.relink([EXT1, EXT2], 'prepare');
    await api.runner.relink([EXT1, EXT2], 'commit');
    await connected(EXT2, 1);
    const probe = await dependent();
    await probe.becomes(true);
    await probe.messaging.call(address(EXT1, tail('emit')), 'changed');

    await vi.waitFor(() => {
      expect(values()).toMatchObject([{ value: 'initial' }, { value: 'changed' }]);
    });
  });

  /** Holds the stop that `prepareReload` makes of an instance with neither hook. */
  async function retiring() {
    const instance = await running();
    instance.handle.hang('stop');
    const next = instance.decoded({ name: 'b' });
    const prepared = instance.runner.prepareReload(next, []);
    const outcome = watch(prepared);
    await instance.logged('drain:done');
    return { ...instance, next, prepared, outcome };
  }

  it('[02 §8] stop() while prepareReload stops the instance waits; commitReload then rejects', async () => {
    const { runner, next, outcome, count } = await retiring();
    const hosts = handles.length;

    const stopping = runner.stop();
    const stopped = watch(stopping);
    await clock.advance(millis(2_999));
    expect(stopped()).toBe('pending');
    expect(runner.state).toBe('stopping');
    await clock.advance(millis(1));
    await stopping;
    await vi.waitFor(() => {
      expect(outcome()).not.toBe('pending');
    });

    await expect(runner.commitReload(next, [])).rejects.toThrow();
    expect(runner.state).toBe('stopped');
    expect(handles).toHaveLength(hosts);
    expect(count('configure')).toBe(1);
  });

  it('[05 §12] a crash while prepareReload stops the instance is no lost instance', async () => {
    const { runner, handle, next, prepared, count } = await retiring();

    handle.crash();
    await prepared;
    expect(entries('fatal')).toEqual([]);
    await runner.commitReload(next, []);

    expect(runner.state).toBe('running');
    expect(count('configure:done')).toBe(2);
    const probe = await dependent();
    await probe.becomes(true);
  });

  it('[02 §7.1] an instance whose configure() failed is not reloaded in place', async () => {
    const knobs = { hooks: 'both' };
    const { runner, configure, decoded, count } = spawn();
    await expect(configure({ ...knobs, failAt: 'configure' })).rejects.toThrow();
    const next = decoded({ ...knobs, name: 'b' });

    await expect(runner.prepareReload(next, [])).rejects.toThrow();
    await expect(runner.commitReload(next, [])).rejects.toThrow();

    expect(count('prepareReload')).toBe(0);
    expect(count('reload')).toBe(0);
    expect(runner.state).toBe('failed');
  });

  it('[05 §12] links changed while they are closed connect only once it listens again', async () => {
    await running();
    await running({ id: 'ext2' });
    const api = spawn({ kind: 'api', id: 'ws', links: [EXT1] });
    await api.configure({ failAt: 'start', failCount: 1 });
    await expect(api.runner.start()).rejects.toThrow();
    await vi.waitFor(() => {
      expect(open(EXT1)).toHaveLength(0);
    });

    await api.runner.relink([EXT1, EXT2], 'commit');
    await clock.advance(millis(60_000));
    expect(open(EXT1)).toHaveLength(0);
    expect(open(EXT2)).toHaveLength(0);
    await api.runner.start();

    await connected(EXT1, 1);
    await connected(EXT2, 1);
  });
});

describe("Runner: the daemon's log file", () => {
  const A = '/var/log/kapsle/a.log';
  const B = '/var/log/kapsle/b.log';

  /** What the instance of `ext1` reads: in `createInstance`, and now. */
  async function reader() {
    const probe = await dependent();
    const read = async () => {
      const res = await probe.messaging.get(address(EXT1, tail('logFile')));
      return res.ok ? res.body : res.error.kind;
    };
    /** The runner's channel and the link are two, so a new path may take a turn to arrive. */
    const reads = (expected: Value) =>
      vi.waitFor(async () => {
        await clock.advance(millis(100));
        await expect(read()).resolves.toEqual(expected);
      });
    return { reads };
  }

  it('[05 §13] daemonLogFile() is undefined without main.logging.file', async () => {
    await running();
    const { reads } = await reader();

    await reads({ atCreate: null, now: null });
  });

  it('[05 §13] a running instance reads the path a reload of only main.logging.file sends', async () => {
    const { runner, decoded, count } = spawn();
    runner.setDaemonLogFile(A);
    await runner.configure(decoded({ hooks: 'both' }));
    await runner.start();
    const { reads } = await reader();
    await reads({ atCreate: A, now: A });

    runner.setDaemonLogFile(B);

    await reads({ atCreate: A, now: B });
    expect(count('reload')).toBe(0);
  });

  it('[02 §10.6] a path set before configure is there in createInstance', async () => {
    const { runner, configure } = spawn();

    runner.setDaemonLogFile(A);
    await configure();
    await runner.start();

    const { reads } = await reader();
    await reads({ atCreate: A, now: A });
  });

  it('[02 §10.6] a later path, or undefined, is read with no call of the instance', async () => {
    const { runner, names } = await running({}, { hooks: 'both' });
    const { reads } = await reader();
    const before = names();

    runner.setDaemonLogFile(A);
    await reads({ atCreate: null, now: A });
    runner.setDaemonLogFile(B);
    await reads({ atCreate: null, now: B });
    runner.setDaemonLogFile(undefined);
    await reads({ atCreate: null, now: null });

    expect(names()).toEqual(before);
    expect(runner.state).toBe('running');
  });

  it.each([
    ['a path set before prepareReload', 'before', B],
    ['a path set between prepareReload and commitReload', 'between', B],
    ['undefined set before prepareReload', 'before', undefined],
  ] as const)(
    '[02 §10.6] a fresh instance of commitReload has the last path: %s',
    async (_, when, last) => {
      const { runner, decoded, events } = spawn();
      runner.setDaemonLogFile(A);
      await runner.configure(decoded());
      await runner.start();
      const next = decoded({ name: 'b' });

      if (when === 'before') runner.setDaemonLogFile(last);
      await runner.prepareReload(next, []);
      if (when === 'between') runner.setDaemonLogFile(last);
      await runner.commitReload(next, []);

      expect(new Set(events().map(({ instance }) => instance)).size).toBe(2);
      const { reads } = await reader();
      await reads({ atCreate: last ?? null, now: last ?? null });
    },
  );

  it('[02 §10.6] on a stopped runner nothing is sent', async () => {
    const { runner, handle } = await running();
    await runner.stop();
    const sent = handle.sent.length;

    runner.setDaemonLogFile(A);
    runner.setDaemonLogFile(undefined);

    expect(handle.sent).toHaveLength(sent);
    expect(runner.state).toBe('stopped');
  });

  it('[02 §8] on a lost instance setDaemonLogFile does nothing', async () => {
    const { runner, handle } = await running();
    handle.crash();
    await vi.waitFor(() => {
      expect(runner.state).toBe('failed');
    });
    const sent = handle.sent.length;

    runner.setDaemonLogFile(A);

    expect(handle.sent).toHaveLength(sent);
    expect(runner.state).toBe('failed');
  });
});

describe('Runner: the state directory', () => {
  const KNOBS = { watchStateDir: true };
  const BOTH = { atCreate: STATE_DIR, now: STATE_DIR };

  /** What each instance read of `ctx.stateDir`, in order. */
  const read = (events: readonly MockEvent[]) =>
    events
      .filter(({ event }) => event === 'stateDir')
      .map(({ atCreate, now }) => ({ atCreate, now }));

  it('[02 §8] the spawn message holds stateDir', () => {
    const { handle } = spawn();

    expect(handle.sent[0]).toMatchObject({ stateDir: STATE_DIR });
  });

  it.each([
    ['driver', 'ext1'],
    ['api', 'ws'],
  ] as const)(
    '[05 §13] ctx.stateDir of the %s is the directory of the factory, from createInstance on',
    async (kind, id) => {
      const { events } = await running({ kind, id }, KNOBS);

      await vi.waitFor(() => {
        expect(read(events())).toEqual([BOTH]);
      });
    },
  );

  it('[05 §13] a fresh instance of commitReload reads ctx.stateDir too', async () => {
    const { runner, decoded, events } = await running({}, KNOBS);
    const next = decoded({ ...KNOBS, name: 'b' });

    await runner.prepareReload(next, []);
    await runner.commitReload(next, []);

    await vi.waitFor(() => {
      expect(read(events())).toEqual([BOTH, BOTH]);
    });
    expect(new Set(events().map(({ instance }) => instance)).size).toBe(2);
  });
});

describe('Runner: the config directory', () => {
  const KNOBS = { watchConfigDir: true };
  const BOTH = { atCreate: CONFIG_DIR, now: CONFIG_DIR };

  /** What each instance read of `ctx.configDir`, in order. */
  const read = (events: readonly MockEvent[]) =>
    events
      .filter(({ event }) => event === 'configDir')
      .map(({ atCreate, now }) => ({ atCreate, now }));

  it('[02 §8] the spawn message holds configDir', () => {
    const { handle } = spawn();

    expect(handle.sent[0]).toMatchObject({ configDir: CONFIG_DIR });
  });

  it.each([
    ['driver', 'ext1'],
    ['api', 'ws'],
  ] as const)(
    '[05 §13] ctx.configDir of the %s is the directory of the factory, from createInstance on',
    async (kind, id) => {
      const { events } = await running({ kind, id }, KNOBS);

      await vi.waitFor(() => {
        expect(read(events())).toEqual([BOTH]);
      });
    },
  );

  it('[05 §13] a fresh instance of commitReload reads ctx.configDir too', async () => {
    const { runner, decoded, events } = await running({}, KNOBS);
    const next = decoded({ ...KNOBS, name: 'b' });

    await runner.prepareReload(next, []);
    await runner.commitReload(next, []);

    await vi.waitFor(() => {
      expect(read(events())).toEqual([BOTH, BOTH]);
    });
    expect(new Set(events().map(({ instance }) => instance)).size).toBe(2);
  });
});

describe('Runner: private links', () => {
  const EXT2 = driverId('ext2');
  const KNOBS = { watchLinks: true };

  type Instance = ReturnType<typeof spawn>;
  const atCreate = (instance: Instance) =>
    instance.events().findLast(({ event }) => event === 'links')?.atCreate;
  const changes = (instance: Instance) => instance.events().filter(({ event }) => event === 'link');

  /** The api `ws` linked to `links`, of which `ext1` alone runs and is up. */
  async function api(links: readonly DriverId[]) {
    await running();
    const instance = await running({ kind: 'api', id: 'ws', links }, KNOBS);
    await vi.waitFor(async () => {
      await clock.advance(millis(100));
      expect(net.links.filter((link) => link.path === SOCKET)).toHaveLength(1);
    });
    await clock.advance(millis(0));
    return instance;
  }

  /** Waits for the `onLink` calls after the first `from`, in any order. */
  const heard = (instance: Instance, from: number, expected: readonly object[]) =>
    vi.waitFor(async () => {
      await clock.advance(millis(100));
      const got = changes(instance)
        .slice(from)
        .map(({ driver, up, private: isPrivate }) => ({ driver, up, private: isPrivate ?? false }))
        .sort((a, b) => String(a.driver).localeCompare(String(b.driver)));
      expect(got).toEqual(expected);
    });

  it('[05 §13] a change of private alone fires onLink with the current up', async () => {
    const instance = await api([EXT1, EXT2]);
    let from = changes(instance).length;

    instance.runner.setPrivateLinks([EXT1, EXT2]);
    await heard(instance, from, [
      { driver: 'ext1', up: true, private: true },
      { driver: 'ext2', up: false, private: true },
    ]);
    from = changes(instance).length;
    instance.runner.setPrivateLinks([EXT2]);

    await heard(instance, from, [{ driver: 'ext1', up: true, private: false }]);
  });

  it('[05 §4] a link opened after it was listed as private has private: true', async () => {
    const instance = await api([EXT1]);
    const from = changes(instance).length;

    instance.runner.setPrivateLinks([EXT2]);
    await instance.runner.relink([EXT1, EXT2], 'commit');
    await running({ id: 'ext2' });

    await vi.waitFor(async () => {
      await clock.advance(millis(100));
      const opened = changes(instance).slice(from);
      expect(opened.at(-1)).toMatchObject({ driver: 'ext2', up: true, private: true });
      expect(opened.filter(({ driver }) => driver === 'ext1')).toEqual([]);
    });
  });

  it('[02 §10.6] setPrivateLinks before configure is there in createInstance', async () => {
    const instance = spawn({ kind: 'api', id: 'ws', links: [EXT1, EXT2] });

    instance.runner.setPrivateLinks([EXT2]);
    await instance.configure(KNOBS);

    await vi.waitFor(() => {
      expect(atCreate(instance)).toEqual([{ driver: 'ext1' }, { driver: 'ext2', private: true }]);
    });
  });

  it('[02 §10.6] a later list of private links is read with no call of the instance', async () => {
    const instance = await api([EXT1]);
    const lifecycle = () => instance.names().filter((name) => name !== 'link');
    const before = lifecycle();
    const from = changes(instance).length;

    instance.runner.setPrivateLinks([EXT1]);

    await heard(instance, from, [{ driver: 'ext1', up: true, private: true }]);
    expect(lifecycle()).toEqual(before);
    expect(instance.runner.state).toBe('running');
  });

  it.each(['before', 'between'] as const)(
    '[02 §10.6] a fresh instance of commitReload has the last private links: set %s prepareReload',
    async (when) => {
      const instance = spawn({ kind: 'api', id: 'ws', links: [EXT1, EXT2] });
      const { runner, decoded, events } = instance;
      runner.setPrivateLinks([EXT1]);
      await runner.configure(decoded(KNOBS));
      await runner.start();
      const next = decoded({ ...KNOBS, name: 'b' });

      if (when === 'before') runner.setPrivateLinks([EXT2]);
      await runner.prepareReload(next, [EXT1, EXT2]);
      if (when === 'between') runner.setPrivateLinks([EXT2]);
      await runner.commitReload(next, [EXT1, EXT2]);

      await vi.waitFor(() => {
        expect(new Set(events().map((event) => event.instance)).size).toBe(2);
        expect(atCreate(instance)).toEqual([{ driver: 'ext1' }, { driver: 'ext2', private: true }]);
      });
    },
  );

  it('[02 §10.6] on a stopped runner setPrivateLinks sends nothing', async () => {
    const { runner, handle } = await running({ kind: 'api', id: 'ws', links: [EXT1] });
    await runner.stop();
    const sent = handle.sent.length;

    runner.setPrivateLinks([EXT1]);
    runner.setPrivateLinks([]);

    expect(handle.sent).toHaveLength(sent);
    expect(runner.state).toBe('stopped');
  });

  it('[02 §8] on a lost instance setPrivateLinks does nothing', async () => {
    const { runner, handle } = await running({ kind: 'api', id: 'ws', links: [EXT1] });
    handle.crash();
    await vi.waitFor(() => {
      expect(runner.state).toBe('failed');
    });
    const sent = handle.sent.length;

    runner.setPrivateLinks([EXT1]);

    expect(handle.sent).toHaveLength(sent);
    expect(runner.state).toBe('failed');
  });
});
