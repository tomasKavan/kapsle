import { readFileSync } from 'node:fs';
import { cp, mkdir, stat, writeFile } from 'node:fs/promises';
import { connect } from 'node:net';
import path from 'node:path';
import { Writable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import {
  createRunnerFactory,
  createWorkerHandle,
  linkSocketPath,
  startDaemon,
  type Placement,
  type WorkerHandle,
} from '@kapsle/main';
import { driverId } from '@kapsle/module-sdk';
import { expect, onTestFinished, vi } from 'vitest';

import type { E2eContext } from '../harness/context.js';
import { e2e, makeConfig } from '../harness/define.js';

const config = makeConfig({
  id: 'daemon',
  title: 'the daemon with real worker threads and child processes',
  description: 'fixture modules started from a config (02 §10.8, 05 §13)',
});

const MODULES = fileURLToPath(
  new URL('../../../packages/main/tests/fixtures/modules/', import.meta.url),
);
/** Starting threads and processes takes real time. */
const TIMEOUT = { timeout: 30_000 };
const WAIT = { timeout: 15_000, interval: 20 };

/**
 * A `kv-store` that logs its lifecycle to the file `path`, slowly enough that a call made too early
 * shows in the log.
 */
const LOGGED_KV = `
import { appendFileSync } from 'node:fs';

export default ({ Values }) => ({
  meta: { label: { en: 'KV store' } },
  config: Values.struct({ path: Values.optional(Values.string()) }),
  isConfigEqual: () => false,
  createInstance(ctx) {
    let file;
    const record = (event) => {
      if (file !== undefined) {
        appendFileSync(file, JSON.stringify({ event, name: 'kv' }) + '\\n');
      }
    };
    const slow = async (method) => {
      record(method);
      await ctx.clock.sleep(200);
      record(method + ':done');
    };
    return {
      configure(config) {
        file = config.path;
        return slow('configure');
      },
      start: () => slow('start'),
      drain: () => slow('drain'),
      stop: () => slow('stop'),
    };
  },
});
`;

const isObject = (x: unknown): x is Readonly<Record<string, unknown>> =>
  typeof x === 'object' && x !== null;

/** The pid in the answer of `<target>:info`. */
function pidIn(entry: Entry): number {
  const body = entry['body'];
  if (!isObject(body) || typeof body['pid'] !== 'number') {
    throw new Error(`no pid: ${JSON.stringify(entry)}`);
  }
  return body['pid'];
}

interface Entry {
  readonly event: string;
  readonly name: string;
  readonly [key: string]: unknown;
}

/** The real handle; whether it has exited is kept for the test. */
function watched(placement: Placement, exits: boolean[]): WorkerHandle {
  const real = createWorkerHandle(placement);
  const at = exits.push(false) - 1;
  let listener: ((code: number) => void) | undefined;
  real.onExit((code) => {
    exits[at] = true;
    listener?.(code);
  });
  onTestFinished(() => real.terminate());
  return {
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
}

async function world(ctx: E2eContext) {
  const builtInRoot = path.join(ctx.dir, 'node_modules');
  for (const [name, target] of [
    ['module-host', '@kapsle/module-sdk'],
    ['module-ok', 'module-ok'],
    ['module-probe', 'module-probe'],
    ['module-main', 'module-main'],
  ] as const) {
    await cp(path.join(MODULES, name), path.join(builtInRoot, target), { recursive: true });
  }
  const kvDir = path.join(builtInRoot, 'module-kv-logged');
  await mkdir(path.join(kvDir, 'dist'), { recursive: true });
  await writeFile(
    path.join(kvDir, 'package.json'),
    JSON.stringify({
      name: 'module-kv-logged',
      version: '1.0.0',
      type: 'module',
      kapsle: {
        manifest: 2,
        contributes: [{ kind: 'driver', id: 'kv-store', path: './dist/index.js' }],
      },
    }),
  );
  await writeFile(path.join(kvDir, 'dist', 'index.js'), LOGGED_KV);

  const configDir = path.join(ctx.env.KAPSLE_HOME, 'config');
  const stateDir = path.join(ctx.env.KAPSLE_HOME, 'state');
  await mkdir(configDir);
  await mkdir(stateDir);
  const runtimeDir = ctx.env.KAPSLE_RUNTIME_DIR;
  const events = path.join(ctx.dir, 'events');
  const exits: boolean[] = [];
  let log = '';

  const entries = (): Entry[] => {
    let text: string;
    try {
      text = readFileSync(events, 'utf8');
    } catch {
      return [];
    }
    const lines = text
      .split('\n')
      .filter((line) => line !== '')
      .map((line): unknown => JSON.parse(line))
      .filter(isObject);
    // the mock of `module-ok` names its instance only by a random id, and at `configure` by name
    const names = new Map<unknown, unknown>();
    for (const line of lines) {
      const named = line['config'];
      if (isObject(named)) names.set(line['instance'], named['name']);
    }
    return lines.map((line) => ({
      ...line,
      event: String(line['event']),
      name: String(line['name'] ?? names.get(line['instance'])),
    }));
  };

  /** An entry of `module-ok` or `module-probe`, as a line of YAML. */
  const instance = (id: string, type: 'ok' | 'probe', keys: Record<string, unknown> = {}): string =>
    `  ${id}: ${JSON.stringify({ type: `module-${type}`, name: id, events, ...keys })}\n`;

  async function start(staticYaml: string, dynamicYaml?: string) {
    await writeFile(path.join(configDir, 'config.yaml'), staticYaml);
    if (dynamicYaml !== undefined) {
      await writeFile(path.join(stateDir, 'config.dynamic.yaml'), dynamicYaml);
    }
    const result = await startDaemon(
      {
        builtInRoot,
        stateDir,
        configDir,
        kapsleVersion: '1.4.0',
        runtime: { mode: 'user', override: runtimeDir },
      },
      {
        stdout: new Writable({
          write(chunk, _encoding, done) {
            log += String(chunk);
            done();
          },
        }),
        createRunnerFactory: (options) =>
          createRunnerFactory(options, { host: (placement) => watched(placement, exits) }),
      },
    );
    if (!result.ok) throw new Error(`not started: ${JSON.stringify(result)}\n${log}`);
    // stopped after the test, unless the test has done it
    let stopped = false;
    const daemon = {
      stop: () => {
        stopped = true;
        return result.daemon.stop();
      },
      /** Writes the static file and reloads; the config has to be accepted. */
      reload: async (yaml: string): Promise<void> => {
        await writeFile(path.join(configDir, 'config.yaml'), yaml);
        const reloaded = await result.daemon.reload();
        expect(reloaded.ok, `${JSON.stringify(reloaded.issues)}\n${log}`).toBe(true);
      },
    };
    onTestFinished(() => (stopped ? undefined : daemon.stop()));
    return daemon;
  }

  /** The first entry that matches, once there is one. */
  const seen = (match: Partial<Entry>): Promise<Entry> =>
    vi.waitFor(() => {
      const found = entries().find((entry) =>
        Object.entries(match).every(([key, value]) => entry[key] === value),
      );
      if (found === undefined) {
        throw new Error(`no ${JSON.stringify(match)} in ${JSON.stringify(entries())}\n${log}`);
      }
      return found;
    }, WAIT);

  /** Whether the latest `onLink` of `name` for `driver` said up; false when there was none. */
  const up = (name: string, driver: string): boolean =>
    entries().findLast(
      (entry) => entry.event === 'link' && entry.name === name && entry['driver'] === driver,
    )?.['up'] === true;

  return {
    start,
    instance,
    entries,
    seen,
    up,
    exits,
    events,
    socket: (id: string) => linkSocketPath(runtimeDir, driverId(id)),
  };
}

const alive = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** `true` when the listener closes a connection that sends this frame first. */
function refused(socketPath: string, frame: unknown): Promise<boolean> {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(JSON.stringify(frame));
    const prefix = Buffer.alloc(4);
    prefix.writeUInt32BE(body.length);
    const socket = connect(socketPath, () => {
      socket.write(Buffer.concat([prefix, body]));
    });
    socket.on('error', reject);
    socket.on('close', () => {
      resolve(true);
    });
    socket.resume();
    onTestFinished(() => {
      socket.destroy();
    });
  });
}

e2e(config, (test) => {
  test(
    '[02 §10.8] the daemon starts module-ok in both placements from its directories',
    TIMEOUT,
    async ({ ctx }) => {
      const { start, instance, seen, exits } = await world(ctx);

      await start(
        'drivers:\n' +
          instance('PLC', 'ok') +
          instance('EXT', 'ok', { run: 'child_process' }) +
          'apis:\n' +
          instance('ws', 'ok', { drivers: ['PLC', 'EXT'] }) +
          instance('look', 'probe', { drivers: ['PLC', 'EXT'], targets: ['PLC', 'EXT'] }),
      );

      for (const name of ['PLC', 'EXT', 'ws']) await seen({ event: 'start:done', name });
      const pidOf = async (target: string): Promise<number> =>
        pidIn(await seen({ event: 'info', name: 'look', target }));
      expect(await pidOf('PLC')).toBe(process.pid);
      expect(await pidOf('EXT')).not.toBe(process.pid);
      expect(exits).not.toContain(true);
    },
  );

  test(
    '[02 §10.4] kv configure is done before another instance begins its own',
    TIMEOUT,
    async ({ ctx }) => {
      const { start, instance, entries, events } = await world(ctx);

      await start(
        `drivers:\n  kv: ${JSON.stringify({ type: 'kv-store', path: events })}\n` +
          instance('PLC', 'ok') +
          instance('EXT', 'ok', { run: 'child_process' }) +
          'apis:\n' +
          instance('ws', 'ok', { drivers: ['PLC'] }),
      );

      const log = entries();
      const done = log.findIndex((e) => e.name === 'kv' && e.event === 'configure:done');
      const others = log.flatMap((e, at) =>
        e.name !== 'kv' && e.event === 'configure' ? [at] : [],
      );
      expect(done).toBeGreaterThanOrEqual(0);
      expect(others).toHaveLength(3);
      expect(Math.min(...others)).toBeGreaterThan(done);
    },
  );

  for (const method of ['configure', 'start'] as const) {
    test(
      `[02 §7] a failing ${method}: the others run and the dependent sees the link down`,
      TIMEOUT,
      async ({ ctx }) => {
        const { start, instance, seen, up } = await world(ctx);

        await start(
          'drivers:\n' +
            instance('PLC', 'ok') +
            instance('BAD', 'ok', { failAt: method }) +
            'apis:\n' +
            instance('look', 'probe', { drivers: ['PLC', 'BAD'], targets: ['PLC'] }),
        );

        await seen({ event: 'info', name: 'look', target: 'PLC', ok: true });
        await seen({ event: 'start:done', name: 'PLC' });
        await vi.waitFor(() => {
          expect(up('look', 'PLC')).toBe(true);
          expect(up('look', 'BAD')).toBe(false);
        }, WAIT);
      },
    );
  }

  test(
    '[02 §8] daemon stop: apis, then drivers, kv last; every thread and process exits',
    TIMEOUT,
    async ({ ctx }) => {
      const { start, instance, entries, seen, exits, events } = await world(ctx);
      const daemon = await start(
        `drivers:\n  kv: ${JSON.stringify({ type: 'kv-store', path: events })}\n` +
          instance('PLC', 'ok', { delayMs: 100 }) +
          instance('EXT', 'ok', { run: 'child_process' }) +
          'apis:\n' +
          instance('ws', 'ok', { drivers: ['PLC'], delayMs: 200 }) +
          instance('look', 'probe', { drivers: ['EXT'], targets: ['EXT'] }),
      );
      const info = await seen({ event: 'info', name: 'look', target: 'EXT' });
      const pid = pidIn(info);

      await daemon.stop();

      const log = entries();
      const at = (event: string, names: readonly string[]): number[] =>
        names.map((name) => {
          const index = log.findIndex((e) => e.name === name && e.event === event);
          expect(index, `${event} of ${name}`).toBeGreaterThanOrEqual(0);
          return index;
        });
      const apisDone = Math.max(...at('stop:done', ['ws', 'look']));
      expect(Math.min(...at('drain', ['PLC', 'EXT', 'kv']))).toBeGreaterThan(apisDone);
      const driversDone = Math.max(...at('stop:done', ['PLC', 'EXT']));
      expect(at('drain', ['kv'])[0]).toBeGreaterThan(driversDone);
      at('stop:done', ['kv']);
      await vi.waitFor(() => {
        expect(exits).toEqual([true, true, true, true, true, true]);
        expect(alive(pid)).toBe(false);
      }, WAIT);
    },
  );

  for (const run of ['worker_thread', 'child_process'] as const) {
    test(
      `[05 §13] Request, Response and Event cross a link between daemon instances (${run})`,
      TIMEOUT,
      async ({ ctx }) => {
        const { start, instance, seen } = await world(ctx);

        await start(
          'drivers:\n' +
            instance('EXT', 'ok', { run }) +
            'apis:\n' +
            instance('look', 'probe', {
              run,
              drivers: ['EXT'],
              targets: ['EXT'],
              follow: ['EXT'],
            }),
        );

        await seen({ event: 'info', name: 'look', target: 'EXT', ok: true });
        await seen({ event: 'value', name: 'look', value: 'initial' });
        await seen({ event: 'value', name: 'look', value: 'from-look' });
      },
    );
  }

  test('[05 §13] a driver with no dependent has its socket', TIMEOUT, async ({ ctx }) => {
    const { start, instance, socket } = await world(ctx);

    await start('drivers:\n' + instance('LONE', 'ok'));

    expect((await stat(socket('LONE'))).isSocket()).toBe(true);
  });

  test(
    '[05 §13] two dependents of one driver are stamped with their own instanceId and type',
    TIMEOUT,
    async ({ ctx }) => {
      const { start, instance, seen } = await world(ctx);

      await start(
        'drivers:\n' +
          instance('HUB', 'probe') +
          instance('DEP', 'probe', { peers: ['HUB'], targets: ['HUB'] }) +
          'apis:\n' +
          instance('look', 'probe', { drivers: ['HUB'], targets: ['HUB'] }),
      );

      const originOf = async (name: string): Promise<unknown> =>
        (await seen({ event: 'origin', name, target: 'HUB' }))['body'];
      expect(await originOf('look')).toMatchObject({ instanceId: 'look', instanceType: 'api' });
      expect(await originOf('DEP')).toMatchObject({ instanceId: 'DEP', instanceType: 'driver' });
    },
  );

  test(
    '[05 §13] a connection to a daemon driver with another first frame is closed',
    TIMEOUT,
    async ({ ctx }) => {
      const { start, instance, socket } = await world(ctx);
      await start('drivers:\n' + instance('LONE', 'ok'));

      await expect(refused(socket('LONE'), { v: 1, hello: 'me' })).resolves.toBe(true);
    },
  );

  test(
    '[05 §13] a link to a left-out driver stays down and the linking instance runs',
    TIMEOUT,
    async ({ ctx }) => {
      const { start, instance, seen, up } = await world(ctx);

      await start(
        'main: { dynamicConfig: true }\ndrivers:\n' + instance('PLC', 'ok'),
        'revision: 1\ndrivers:\n  GONE: { type: module-gone }\napis:\n' +
          instance('look', 'probe', { drivers: ['PLC', 'GONE'], targets: ['PLC'] }),
      );

      // the instance runs: it has started and talks over its other link
      const links = await seen({ event: 'links', name: 'look' });
      expect(links['links']).toContainEqual({ driver: 'GONE', up: false });
      await seen({ event: 'info', name: 'look', target: 'PLC', ok: true });
      expect(up('look', 'GONE')).toBe(false);
    },
  );

  /** The `up` of every `link` event of `name` for `driver`, in order. */
  const changes = (log: readonly Entry[], name: string, driver: string): unknown[] =>
    log
      .filter((e) => e.event === 'link' && e.name === name && e['driver'] === driver)
      .map((e) => e['up']);

  test(
    '[05 §13] a link added by a reload connects; the listening driver is not touched',
    TIMEOUT,
    async ({ ctx }) => {
      const { start, instance, entries, seen } = await world(ctx);
      const drivers = 'drivers:\n' + instance('A', 'ok') + instance('B', 'ok');
      const look = (links: string[]) => 'apis:\n' + instance('look', 'probe', { drivers: links });
      const daemon = await start(drivers + look(['A']));
      await seen({ event: 'link', name: 'look', driver: 'A', up: true });
      await seen({ event: 'start:done', name: 'B' });
      const ofB = () => entries().filter((e) => e.name === 'B');
      const before = ofB();

      await daemon.reload(drivers + look(['A', 'B']));

      await seen({ event: 'link', name: 'look', driver: 'B', up: true });
      expect(ofB()).toEqual(before);
    },
  );

  test(
    '[05 §13] an unchanged link keeps its connection over an in-place reload',
    TIMEOUT,
    async ({ ctx }) => {
      const { start, instance, entries, seen } = await world(ctx);
      const config = (marker: string, links: string[]) =>
        'drivers:\n' +
        instance('A', 'ok', { hooks: 'both', marker }) +
        instance('B', 'ok') +
        'apis:\n' +
        instance('look', 'probe', { drivers: links });
      const daemon = await start(config('1', ['A']));
      await seen({ event: 'link', name: 'look', driver: 'A', up: true });

      await daemon.reload(config('2', ['A']));
      await seen({ event: 'reload:done', name: 'A' });
      // a later link that is up: a drop of the first one would be recorded by now
      await daemon.reload(config('2', ['A', 'B']));
      await seen({ event: 'link', name: 'look', driver: 'B', up: true });

      expect(changes(entries(), 'look', 'A')).toEqual([true]);
    },
  );

  test(
    '[05 §10] a removed link goes down; the dependents of a replaced driver reconnect',
    TIMEOUT,
    async ({ ctx }) => {
      const { start, instance, entries, seen } = await world(ctx);
      const config = (run: string, links: string[]) =>
        'drivers:\n' +
        instance('A', 'ok', { run }) +
        instance('B', 'ok') +
        'apis:\n' +
        instance('look', 'probe', { drivers: links });
      const daemon = await start(config('worker_thread', ['A', 'B']));
      await seen({ event: 'link', name: 'look', driver: 'A', up: true });
      await seen({ event: 'link', name: 'look', driver: 'B', up: true });

      await daemon.reload(config('worker_thread', ['A']));
      await seen({ event: 'link', name: 'look', driver: 'B', up: false });
      expect(changes(entries(), 'look', 'A')).toEqual([true]);

      // `run` changes, so A is stopped and spawned again (02 §7.1)
      await daemon.reload(config('child_process', ['A']));

      await vi.waitFor(() => {
        expect(changes(entries(), 'look', 'A')).toEqual([true, false, true]);
      }, WAIT);
    },
  );

  for (const run of ['worker_thread', 'child_process'] as const) {
    test(
      `[02 §8] an in-place reload keeps the thread or process (${run})`,
      TIMEOUT,
      async ({ ctx }) => {
        const { start, instance, seen } = await world(ctx);
        const config = (marker: string) =>
          'drivers:\n' + instance('A', 'ok', { run, hooks: 'both', marker });
        const daemon = await start(config('1'));
        const before = await seen({ event: 'start', name: 'A' });

        await daemon.reload(config('2'));

        const after = await seen({ event: 'reload:done', name: 'A' });
        expect([after['instance'], after['pid'], after['threadId']]).toEqual([
          before['instance'],
          before['pid'],
          before['threadId'],
        ]);
      },
    );
  }

  test(
    "[02 §7.1] a driver added under a '*' api is linked without a reload of the api",
    TIMEOUT,
    async ({ ctx }) => {
      const { start, instance, entries, seen } = await world(ctx);
      const apis = 'apis:\n' + instance('look', 'probe', { drivers: ['*'] });
      const daemon = await start('drivers:\n' + instance('A', 'ok') + apis);
      await seen({ event: 'link', name: 'look', driver: 'A', up: true });

      await daemon.reload('drivers:\n' + instance('A', 'ok') + instance('B', 'ok') + apis);

      await seen({ event: 'link', name: 'look', driver: 'B', up: true });
      const ofApi = entries()
        .filter((e) => e.name === 'look')
        .map((e) => e.event);
      expect(ofApi).not.toContain('reload');
      expect(ofApi).not.toContain('stop');
      expect(changes(entries(), 'look', 'A')).toEqual([true]);
    },
  );
});
