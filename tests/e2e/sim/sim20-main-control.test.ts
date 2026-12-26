import { readFileSync } from 'node:fs';
import { cp, mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  assemblePlugins,
  createRunnerFactory,
  createWorkerHandle,
  hostKits,
  startDaemon,
  type Placement,
  type RunnerFactory,
  type RunnerFactoryOptions,
  type WorkerHandle,
} from '@kapsle/main';
import { createPluginRegistry, type MainControl, type ModuleDescriptor } from '@kapsle/module-sdk';
import { expect, onTestFinished, vi } from 'vitest';

import type { E2eContext } from '../harness/context.js';
import { e2e, makeConfig } from '../harness/define.js';

const config = makeConfig({
  id: 'main-control',
  title: 'the control channel of the main driver',
  description: 'the channel over a real worker thread and child process (02 §8, 03 §2.2)',
});

const MODULES = fileURLToPath(
  new URL('../../../packages/main/tests/fixtures/modules/', import.meta.url),
);
/** Starting threads and processes takes real time. */
const TIMEOUT = { timeout: 30_000 };
const WAIT = { timeout: 15_000, interval: 20 };
const PLACEMENTS = ['worker_thread', 'child_process'] as const;

type Line = Readonly<Record<string, unknown>>;

const isObject = (x: unknown): x is Line => typeof x === 'object' && x !== null;

async function world(ctx: E2eContext) {
  const builtInRoot = path.join(ctx.dir, 'node_modules');
  for (const [name, target] of [
    ['module-host', '@kapsle/module-sdk'],
    ['module-kv-store', 'module-kv-store'],
    ['module-ok', 'module-ok'],
    ['module-control', 'module-control'],
  ] as const) {
    await cp(path.join(MODULES, name), path.join(builtInRoot, target), { recursive: true });
  }
  const configDir = path.join(ctx.env.KAPSLE_HOME, 'config');
  const stateDir = path.join(ctx.env.KAPSLE_HOME, 'state');
  await mkdir(configDir);
  await mkdir(stateDir);
  const events = path.join(ctx.dir, 'events');
  let spawnedHosts = 0;
  let exitedHosts = 0;
  let exitCalls = 0;
  let log = '';

  const lines = (): Line[] => {
    let text: string;
    try {
      text = readFileSync(events, 'utf8');
    } catch {
      return [];
    }
    return text
      .split('\n')
      .filter((line) => line !== '')
      .map((line): unknown => JSON.parse(line))
      .filter(isObject);
  };
  /** The first line that matches, once there is one. */
  const seen = (match: Line): Promise<Line> =>
    vi.waitFor(() => {
      const found = lines().find((line) =>
        Object.entries(match).every(([key, value]) => line[key] === value),
      );
      if (found === undefined) {
        throw new Error(`no ${JSON.stringify(match)} in ${JSON.stringify(lines())}\n${log}`);
      }
      return found;
    }, WAIT);

  /** The real handle, its exit counted. */
  const host = (placement: Placement): WorkerHandle => {
    const real = createWorkerHandle(placement);
    spawnedHosts += 1;
    let listener: ((code: number) => void) | undefined;
    real.onExit((code) => {
      exitedHosts += 1;
      listener?.(code);
    });
    onTestFinished(() => real.terminate());
    return {
      ...(real.pid === undefined ? {} : { pid: real.pid }),
      ...(real.threadId === undefined ? {} : { threadId: real.threadId }),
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
    };
  };

  const writeStatic = (drivers: Record<string, unknown>): Promise<void> =>
    writeFile(path.join(configDir, 'config.yaml'), JSON.stringify({ drivers }));
  const ok = (name: string, keys: Line = {}) => ({ type: 'module-ok', name, events, ...keys });

  async function start(drivers: Record<string, unknown>) {
    await writeStatic(drivers);
    const options = {
      builtInRoot,
      stateDir,
      configDir,
      kapsleVersion: '1.4.0',
      runtime: { mode: 'user' as const, override: ctx.env.KAPSLE_RUNTIME_DIR },
    };
    let factory: RunnerFactory | undefined;
    let control: MainControl | undefined;
    const result = await startDaemon(options, {
      stdout: new Writable({
        write(chunk, _encoding, done) {
          log += String(chunk);
          done();
        },
      }),
      exit: () => {
        exitCalls += 1;
      },
      createRunnerFactory: (given: RunnerFactoryOptions) => {
        control = given.mainControl;
        factory = createRunnerFactory(given, { host });
        return factory;
      },
    });
    if (!result.ok) throw new Error(`not started: ${JSON.stringify(result)}\n${log}`);
    onTestFinished(() => result.daemon.stop());

    /**
     * `main` does not spawn the `main` driver yet: this spawns a fixture as it, with the factory,
     * and so the `mainControl`, of the daemon.
     */
    async function spawnMain(placement: Placement, calls: readonly string[] = []) {
      const { manifest } = await assemblePlugins(options);
      const registry = createPluginRegistry(manifest, hostKits);
      const module = await registry.resolve<ModuleDescriptor<unknown>>('driver', 'module-control');
      if (factory === undefined) throw new Error('no factory');
      const runner = factory.spawn(
        module,
        'driver',
        'main',
        'module-control',
        placement,
        [],
        manifest,
      );
      onTestFinished(() => runner.stop());
      await runner.configure({ name: 'main', events, calls: [...calls] });
      await runner.start();
    }

    return {
      daemon: result.daemon,
      spawnMain,
      control: (): MainControl => {
        if (control === undefined) throw new Error('the factory got no mainControl');
        return control;
      },
    };
  }

  return {
    start,
    writeStatic,
    ok,
    lines,
    seen,
    events,
    exitCalls: () => exitCalls,
    running: () => spawnedHosts - exitedHosts,
  };
}

e2e(config, (test) => {
  for (const run of PLACEMENTS) {
    test(
      `[02 §8] the \`main\` driver has mainControl, another driver not (${run})`,
      TIMEOUT,
      async ({ ctx }) => {
        const { start, seen, events } = await world(ctx);
        const { spawnMain } = await start({
          OTHER: { type: 'module-control', name: 'OTHER', events, run },
        });

        await spawnMain(run);

        await seen({ event: 'control', name: 'main', has: true });
        await seen({ event: 'control', name: 'OTHER', has: false });
      },
    );

    test(
      `[02 §8] a snapshot on start and a later onChange cross (${run})`,
      TIMEOUT,
      async ({ ctx }) => {
        const { start, writeStatic, ok, lines, seen } = await world(ctx);
        const { daemon, spawnMain } = await start({ A: ok('A') });
        await spawnMain(run);

        expect(await seen({ event: 'snapshot' })).toMatchObject({
          mode: 'static',
          revision: 0,
          keys: ['drivers.A', 'drivers.kv'],
          dates: true,
          registry: 'https://registry.npmjs.org',
        });
        await writeStatic({ A: ok('A'), B: ok('B') });
        await daemon.reload();

        await vi.waitFor(() => {
          expect(lines().findLast((line) => line['event'] === 'change')).toMatchObject({
            keys: ['drivers.A', 'drivers.B', 'drivers.kv'],
            dates: true,
          });
        }, WAIT);
      },
    );

    test(
      `[02 §8] restart and reload reach main, and a rejection comes back (${run})`,
      TIMEOUT,
      async ({ ctx }) => {
        const { start, writeStatic, ok, lines, seen } = await world(ctx);
        const { spawnMain } = await start({ A: ok('A') });
        await writeStatic({ A: ok('A'), B: ok('B') });

        await spawnMain(run, ['restart drivers.A', 'restart drivers.NOPE', 'reload']);

        await seen({ event: 'answer', call: 'restart drivers.A' });
        await seen({ event: 'refused', call: 'restart drivers.NOPE' });
        await seen({ event: 'answer', call: 'reload' });
        // `A` twice for its restart, `B` once for the reload
        await vi.waitFor(() => {
          expect(lines().filter((line) => line['event'] === 'start:done')).toHaveLength(3);
          const change = lines().findLast((line) => line['event'] === 'change');
          expect(change?.['keys']).toContain('drivers.B');
        }, WAIT);
      },
    );

    test(
      `[02 §8] restartDaemon from a \`main\` driver: it gets the answer, then all end (${run})`,
      TIMEOUT,
      async ({ ctx }) => {
        const { start, ok, lines, seen, exitCalls, running } = await world(ctx);
        const { spawnMain } = await start({ A: ok('A', { run }) });

        await spawnMain(run, ['restartDaemon']);

        await seen({ event: 'answer', call: 'restartDaemon' });
        await vi.waitFor(() => {
          expect(exitCalls()).toBe(1);
          expect(lines().filter((line) => line['event'] === 'stop:done')).toHaveLength(1);
          // only the fixture spawned as `main`, which is no instance of the daemon
          expect(running()).toBe(1);
        }, WAIT);
      },
    );
  }

  test('[03 §2.3] pid of a child process, threadId of a worker', TIMEOUT, async ({ ctx }) => {
    const { start, ok, seen, lines } = await world(ctx);
    const { control } = await start({ T: ok('T'), P: ok('P', { run: 'child_process' }) });
    await seen({ event: 'configure' });

    /** The `configure` line of the instance `name` of `module-ok`. */
    const configured = (name: string): Line | undefined =>
      lines().find((line) => {
        const given = line['config'];
        return isObject(given) && given['name'] === name;
      });
    const info = (key: string) =>
      control()
        .snapshot()
        .instances.find((i) => i.key === key);

    await vi.waitFor(() => {
      expect(info('drivers.P')?.pid).toBe(configured('P')?.['pid']);
      expect(info('drivers.T')?.threadId).toBe(configured('T')?.['threadId']);
    }, WAIT);
    expect(info('drivers.P')?.pid).not.toBe(process.pid);
    expect(info('drivers.P')?.threadId).toBeUndefined();
    expect(info('drivers.T')?.pid).toBeUndefined();
  });
});
