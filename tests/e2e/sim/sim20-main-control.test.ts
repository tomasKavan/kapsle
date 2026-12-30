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
    ['module-main', 'module-main'],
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

  /**
   * Starts the daemon. With `main`, the `main` driver it spawns is the fixture `module-control`,
   * which makes `calls`; `beforeConfigure` runs once the daemon has read its files.
   */
  async function start(
    drivers: Record<string, unknown>,
    main?: {
      readonly run: Placement;
      readonly calls?: readonly string[];
      readonly beforeConfigure?: () => Promise<void>;
    },
  ) {
    await writeStatic(drivers);
    const options = {
      builtInRoot,
      stateDir,
      configDir,
      kapsleVersion: '1.4.0',
      runtime: { mode: 'user' as const, override: ctx.env.KAPSLE_RUNTIME_DIR },
    };
    let control: MainControl | undefined;
    const { manifest } = await assemblePlugins(options);
    const registry = createPluginRegistry(manifest, hostKits);
    const fixture = await registry.resolve<ModuleDescriptor<unknown>>('driver', 'module-control');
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
        const real = createRunnerFactory(given, { host });
        if (main === undefined) return real;
        const factory: RunnerFactory = {
          spawn: (descriptor, kind, id, type, placement, links, all) => {
            if (kind !== 'driver' || id !== 'main') {
              return real.spawn(descriptor, kind, id, type, placement, links, all);
            }
            const runner = real.spawn(fixture, kind, id, 'module-control', main.run, links, all);
            const configure = runner.configure.bind(runner);
            runner.configure = async () => {
              await main.beforeConfigure?.();
              await configure({ name: 'main', events, calls: [...(main.calls ?? [])] });
            };
            return runner;
          },
        };
        return factory;
      },
    });
    if (!result.ok) throw new Error(`not started: ${JSON.stringify(result)}\n${log}`);
    onTestFinished(() => result.daemon.stop());

    return {
      daemon: result.daemon,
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
        await start({ OTHER: { type: 'module-control', name: 'OTHER', events, run } }, { run });

        await seen({ event: 'control', name: 'main', has: true });
        await seen({ event: 'control', name: 'OTHER', has: false });
      },
    );

    test(
      `[02 §8] a snapshot on start and a later onChange cross (${run})`,
      TIMEOUT,
      async ({ ctx }) => {
        const { start, writeStatic, ok, lines, seen } = await world(ctx);
        const { daemon } = await start({ A: ok('A') }, { run });

        expect(await seen({ event: 'snapshot' })).toMatchObject({
          mode: 'static',
          revision: 0,
          keys: ['drivers.A', 'drivers.kv', 'drivers.main'],
          dates: true,
          registry: 'https://registry.npmjs.org',
        });
        await writeStatic({ A: ok('A'), B: ok('B') });
        await daemon.reload();

        await vi.waitFor(() => {
          expect(lines().findLast((line) => line['event'] === 'change')).toMatchObject({
            keys: ['drivers.A', 'drivers.B', 'drivers.kv', 'drivers.main'],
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
        await start(
          { A: ok('A') },
          {
            run,
            calls: ['restart drivers.A', 'restart drivers.NOPE', 'reload'],
            // the reload then has something to add
            beforeConfigure: () => writeStatic({ A: ok('A'), B: ok('B') }),
          },
        );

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
        await start({ A: ok('A', { run }) }, { run, calls: ['restartDaemon'] });

        await seen({ event: 'answer', call: 'restartDaemon' });
        await vi.waitFor(() => {
          expect(exitCalls()).toBe(1);
          expect(lines().filter((line) => line['event'] === 'stop:done')).toHaveLength(1);
          expect(running()).toBe(0);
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
