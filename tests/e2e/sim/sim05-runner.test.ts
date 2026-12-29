import { readFileSync } from 'node:fs';
import { stat } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { threadId } from 'node:worker_threads';
import {
  createDispatcher,
  createRunnerFactory,
  createWorkerHandle,
  linkSocketPath,
  prepareRuntimeDir,
  type Placement,
  type WorkerHandle,
} from '@kapsle/main';
import {
  address,
  apiId,
  assembleManifest,
  createPluginRegistry,
  driverId,
  SystemClock,
  tail,
  type Event,
  type InstanceKind,
  type ModuleDescriptor,
  type Value,
} from '@kapsle/module-sdk';
import { FakeLogger } from '@kapsle/module-sdk/testing';
import { expect, onTestFinished, vi } from 'vitest';

import type { E2eContext } from '../harness/context.js';
import { e2e, makeConfig } from '../harness/define.js';

const config = makeConfig({
  id: 'runner',
  title: 'the runner with a real worker thread and child process',
  description: 'module-ok in both placements (02 §10.8, 05 §13)',
});

const MODULES = fileURLToPath(
  new URL('../../../packages/main/tests/fixtures/modules/', import.meta.url),
);
const EXT1 = driverId('ext1');
const EXT2 = driverId('ext2');
/** Starting a thread or process, and the 3 s limit of a stop, take real time. */
const TIMEOUT = { timeout: 20_000 };
const WAIT = { timeout: 10_000, interval: 10 };

/** The handle of one instance, with what the test needs to know about it. */
interface Watched {
  readonly handle: WorkerHandle;
  exited(): boolean;
}

/** The real handle; its `exit` is also reported to the test. */
function watched(placement: Placement): Watched {
  const real = createWorkerHandle(placement);
  let exited = false;
  let listener: ((code: number) => void) | undefined;
  real.onExit((code) => {
    exited = true;
    listener?.(code);
  });
  return {
    handle: {
      postMessage: (msg) => {
        real.postMessage(msg);
      },
      onMessage: (cb) => {
        real.onMessage(cb);
      },
      onError: (cb) => {
        real.onError(cb);
      },
      onExit: (cb) => {
        listener = cb;
      },
      terminate: () => real.terminate(),
    },
    exited: () => exited,
  };
}

/** What the mock answers on `info`. */
interface Info {
  readonly pid: number;
  readonly threadId: number;
  readonly instance: string;
}

const isObject = (x: unknown): x is object => typeof x === 'object' && x !== null;
const isInfo = (x: unknown): x is Info =>
  isObject(x) && 'pid' in x && 'threadId' in x && 'instance' in x;

async function world(ctx: E2eContext, placement: Placement) {
  const dir = await prepareRuntimeDir({ mode: 'user', override: ctx.env.KAPSLE_RUNTIME_DIR });
  if (!dir.ok) throw new Error(dir.kind);
  const { manifest } = await assembleManifest({
    roots: [{ source: 'builtin', path: MODULES }],
    disabled: [],
    kapsleVersion: '1.4.0',
  });
  const registry = createPluginRegistry(manifest, {
    driver: { driverKit: {}, modbus: {}, line: {} },
    api: { ws: {} },
  });
  const descriptor = await registry.resolve<ModuleDescriptor<unknown>>('driver', 'module-ok');
  const runtimeDir = dir.path;
  const clock = new SystemClock();
  const log = new FakeLogger();
  const hosts: Watched[] = [];
  const factory = createRunnerFactory(
    {
      runtimeDir,
      stateDir: ctx.dir,
      configDir: ctx.dir,
      clock,
      sinks: { log, write: () => undefined },
    },
    {
      host: (where) => {
        const host = watched(where);
        hosts.push(host);
        return host.handle;
      },
    },
  );

  function spawn(kind: InstanceKind = 'driver', id: string = EXT1) {
    const runner = factory.spawn(descriptor, kind, id, 'module-ok', placement, [], manifest);
    const host = hosts.at(-1);
    if (host === undefined) throw new Error('spawn asked for no host');
    onTestFinished(() => host.handle.terminate());
    const file = path.join(ctx.dir, `events-${String(hosts.length)}`);
    const events = (): object[] => {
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
        .filter(isObject);
    };
    const names = (): string[] =>
      events().map((entry) => ('event' in entry ? String(entry.event) : ''));
    return {
      runner,
      host,
      events,
      names,
      count: (event: string) => names().filter((name) => name === event).length,
      configure: (knobs: Record<string, Value> = {}) =>
        runner.configure(descriptor.config.codec.decode({ name: 'a', events: file, ...knobs })),
    };
  }

  /** A dependent of `driver`, in the test's own process. */
  async function dependent(driver = EXT1) {
    const dispatcher = await createDispatcher({
      instanceId: apiId('probe'),
      instanceType: 'api',
      runtimeDir,
      links: [driver],
      clock,
      log: new FakeLogger(),
    });
    onTestFinished(() => dispatcher.close());
    const { messaging } = dispatcher;
    const up = () => messaging.links().some((link) => link.up);
    const becomes = (wanted: boolean) =>
      vi.waitFor(() => {
        expect(up()).toBe(wanted);
      }, WAIT);
    const info = async () => {
      const res = await messaging.get(address(driver, tail('info')));
      if (!res.ok || !isInfo(res.body)) throw new Error(`no info: ${JSON.stringify(res)}`);
      return res.body;
    };
    /** Waits until the instance reads `expected` as its `ctx.daemonLogFile()`. */
    const readsLogFile = (expected: Value) =>
      vi.waitFor(async () => {
        const res = await messaging.get(address(driver, tail('logFile')));
        expect(res.ok ? res.body : res.error.kind).toEqual(expected);
      }, WAIT);
    return { messaging, becomes, info, readsLogFile };
  }

  return { spawn, dependent, log, socket: linkSocketPath(runtimeDir, EXT1) };
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

e2e(config, (test) => {
  for (const placement of ['worker_thread', 'child_process'] as const) {
    test(
      `[02 §10.8] the instance runs outside main's thread (${placement})`,
      TIMEOUT,
      async ({ ctx }) => {
        const { spawn, dependent } = await world(ctx, placement);
        const driver = spawn();
        await driver.configure();
        await driver.runner.start();
        const probe = await dependent();
        await probe.becomes(true);

        const info = await probe.info();

        if (placement === 'child_process') expect(info.pid).not.toBe(process.pid);
        else {
          expect(info.pid).toBe(process.pid);
          expect(info.threadId).not.toBe(threadId);
        }
      },
    );

    test(
      `[02 §10.8] stop() runs drain, then stop, and the host exits (${placement})`,
      TIMEOUT,
      async ({ ctx }) => {
        const { spawn, dependent } = await world(ctx, placement);
        const driver = spawn();
        await driver.configure();
        await driver.runner.start();
        const probe = await dependent();
        await probe.becomes(true);
        const { pid } = await probe.info();

        await driver.runner.stop();

        expect(driver.names().slice(-4)).toEqual(['drain', 'drain:done', 'stop', 'stop:done']);
        expect(driver.runner.state).toBe('stopped');
        await vi.waitFor(() => {
          expect(driver.host.exited()).toBe(true);
          if (placement === 'child_process') expect(alive(pid)).toBe(false);
        }, WAIT);
      },
    );

    test(
      `[02 §10.8] after a failed start() the host lives; a retry uses the same instance (${placement})`,
      TIMEOUT,
      async ({ ctx }) => {
        const { spawn, dependent } = await world(ctx, placement);
        const driver = spawn();
        const probe = await dependent();
        await driver.configure({ failAt: 'start', failCount: 1 });
        await probe.becomes(true);
        const before = await probe.info();

        await expect(driver.runner.start()).rejects.toThrow('mock start failure');
        expect(driver.runner.state).toBe('failed');
        expect(driver.host.exited()).toBe(false);
        await probe.becomes(false);

        await driver.runner.start();

        expect(driver.runner.state).toBe('running');
        await probe.becomes(true);
        expect((await probe.info()).instance).toBe(before.instance);
      },
    );

    test(
      `[02 §10.8] configure and start are two calls; start and stop are idempotent (${placement})`,
      TIMEOUT,
      async ({ ctx }) => {
        const { spawn } = await world(ctx, placement);
        const driver = spawn();

        await driver.configure();
        expect(driver.names()).toEqual(['configure', 'configure:done']);
        await driver.runner.start();
        await driver.runner.start();
        await driver.runner.stop();
        await driver.runner.stop();

        expect(driver.count('start')).toBe(1);
        expect(driver.count('stop')).toBe(1);
      },
    );

    test(
      `[02 §10.8] a rejected configure() fails the runner (${placement})`,
      TIMEOUT,
      async ({ ctx }) => {
        const { spawn } = await world(ctx, placement);
        const driver = spawn();

        await expect(driver.configure({ failAt: 'configure' })).rejects.toThrow(
          'mock configure failure',
        );
        expect(driver.runner.state).toBe('failed');
      },
    );

    test(
      `[02 §10.8] a driver and an api with one id each get their kind (${placement})`,
      TIMEOUT,
      async ({ ctx }) => {
        const { spawn, dependent, socket } = await world(ctx, placement);
        const driver = spawn('driver', EXT1);
        await driver.configure();
        const api = spawn('api', EXT1);
        await api.configure();
        const probe = await dependent();
        await probe.becomes(true);

        // the api did not take over the socket of the driver, and its stop leaves it
        await api.runner.stop();

        expect((await stat(socket)).isSocket()).toBe(true);
        expect((await probe.info()).instance).toBeDefined();
      },
    );

    test(
      `[05 §10] ctx.id and ctx.type are the instance's own (${placement})`,
      TIMEOUT,
      async ({ ctx }) => {
        const { spawn } = await world(ctx, placement);
        for (const [kind, id] of [
          ['driver', EXT1],
          ['api', 'ws'],
        ] as const) {
          const instance = spawn(kind, id);

          await instance.configure({ identity: true });

          expect(instance.events()).toContainEqual(
            expect.objectContaining({ event: 'identity', id, type: 'module-ok' }),
          );
        }
      },
    );

    test(
      `[02 §10.8] the daemon's log file, set before configure and changed later (${placement})`,
      TIMEOUT,
      async ({ ctx }) => {
        const { spawn, dependent } = await world(ctx, placement);
        const driver = spawn();
        const first = path.join(ctx.dir, 'a.log');
        const second = path.join(ctx.dir, 'b.log');

        driver.runner.setDaemonLogFile(first);
        await driver.configure();
        await driver.runner.start();
        const probe = await dependent();
        await probe.becomes(true);
        await probe.readsLogFile({ atCreate: first, now: first });

        driver.runner.setDaemonLogFile(second);
        await probe.readsLogFile({ atCreate: first, now: second });
        driver.runner.setDaemonLogFile(undefined);
        await probe.readsLogFile({ atCreate: first, now: null });
      },
    );

    for (const method of ['drain', 'stop'] as const) {
      test(
        `[02 §10.8] a hung ${method}(): stop() resolves, stopped, one warn, host exits (${placement})`,
        TIMEOUT,
        async ({ ctx }) => {
          const { spawn, log } = await world(ctx, placement);
          const driver = spawn();
          await driver.configure({ hangAt: method });
          await driver.runner.start();

          await driver.runner.stop();

          expect(driver.runner.state).toBe('stopped');
          expect(driver.count('stop')).toBe(method === 'drain' ? 0 : 1);
          expect(log.entries.filter((entry) => entry.level === 'warn')).toHaveLength(1);
          await vi.waitFor(() => {
            expect(driver.host.exited()).toBe(true);
          }, WAIT);
        },
      );
    }

    test(
      `[05 §13] a killed driver: failed, links closed, path freed, others run (${placement})`,
      TIMEOUT,
      async ({ ctx }) => {
        const { spawn, dependent, socket, log } = await world(ctx, placement);
        const driver = spawn('driver', EXT1);
        const other = spawn('driver', EXT2);
        for (const instance of [driver, other]) {
          await instance.configure();
          await instance.runner.start();
        }
        const probe = await dependent(EXT1);
        const otherProbe = await dependent(EXT2);
        await probe.becomes(true);
        await otherProbe.becomes(true);

        // from outside, not by the runner
        if (placement === 'child_process') process.kill((await probe.info()).pid, 'SIGKILL');
        else await driver.host.handle.terminate();

        await vi.waitFor(async () => {
          expect(driver.runner.state).toBe('failed');
          await expect(stat(socket)).rejects.toThrow('ENOENT');
        }, WAIT);
        await probe.becomes(false);
        expect(log.entries.filter((entry) => entry.level === 'fatal')).toMatchObject([
          { fields: { instanceId: 'ext1' } },
        ]);
        expect(other.runner.state).toBe('running');
        await expect(otherProbe.info()).resolves.toMatchObject({});
      },
    );

    test(
      `[05 §13] a killed driver spawned again gets the subscriptions back (${placement})`,
      TIMEOUT,
      async ({ ctx }) => {
        const { spawn, dependent } = await world(ctx, placement);
        const first = spawn();
        await first.configure();
        await first.runner.start();
        const probe = await dependent();
        await probe.becomes(true);
        const events: Event[] = [];
        const target = address(EXT1, tail('di', '01'));
        const next = async (count: number) => {
          await vi.waitFor(() => {
            expect(events.length).toBeGreaterThanOrEqual(count);
          }, WAIT);
          const event = events[count - 1];
          if (event === undefined) throw new Error('no event');
          return event;
        };
        const emit = (value: number | string) =>
          probe.messaging.call(address(EXT1, tail('emit')), value);
        probe.messaging.subscribe(target, (event) => {
          events.push(event);
        });
        await next(1);
        let last = 0;
        for (const value of [1, 2, 3, 4, 5]) {
          await emit(value);
          const event = await next(value + 1);
          expect(event.value).toBe(value);
          last = event.seq;
        }

        if (placement === 'child_process') process.kill((await probe.info()).pid, 'SIGKILL');
        else await first.host.handle.terminate();
        await probe.becomes(false);
        await vi.waitFor(() => {
          expect(first.runner.state).toBe('failed');
        }, WAIT);
        const second = spawn();
        await second.configure();
        await second.runner.start();

        const replayed = await next(7);
        expect(replayed).toMatchObject({ address: target, value: 'initial' });
        expect(replayed.seq).toBeLessThan(last);
        await emit('later');
        expect(await next(8)).toMatchObject({ value: 'later' });
      },
    );
  }
});
