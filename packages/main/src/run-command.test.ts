import { EventEmitter } from 'node:events';
import { resolve } from 'node:path';
import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';

import type { DaemonOptions, DaemonStart } from './daemon.js';
import type { DaemonReload } from './daemon-reload.js';
import { runCommand, type RunCommandInput } from './run-command.js';
import { FakeDirectoriesFs } from './testing/fake-directories-fs.js';
import { FakeRunUser } from './testing/fake-run-user.js';

const CONFFILE = '/etc/kapsle/config.yaml';
const STATE = '/var/lib/kapsle';
const KAPSLE = { uid: 990, gid: 990 };
/** What a missing static file means in user mode: the lines of the conffile (basics/01 §3.3.1). */
const CONFFILE_CONTENT = { main: { dynamicConfig: true, bootstrap: { enabled: 'auto' } } };

/** Lets what is under way run as far as it can. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 50; turn += 1) await new Promise((done) => setImmediate(done));
}

interface Setup {
  readonly mode?: 'service' | 'user';
  /** The user the command is started as. */
  readonly uid?: number;
  /** Who owns the state directory of service mode; `null`: it is missing. */
  readonly owner?: { readonly uid: number; readonly gid: number } | null;
  readonly input?: Partial<RunCommandInput>;
  /** What `startDaemon` answers; default: a daemon. */
  readonly refusal?: Extract<DaemonStart, { ok: false }>;
}

function setup({ mode = 'user', uid = 1000, owner = KAPSLE, input, refusal }: Setup = {}) {
  const directoriesFs = new FakeDirectoriesFs();
  if (mode === 'service') directoriesFs.put(CONFFILE);
  const user = new FakeRunUser(uid);
  if (owner !== null) user.put(STATE, owner);
  const signals = new EventEmitter();
  let output = '';
  const collect = () =>
    new Writable({
      write(chunk, _encoding, done) {
        output += String(chunk);
        done();
      },
    });

  const starts: { readonly options: DaemonOptions; readonly uid: number }[] = [];
  const daemon: {
    reloads: number;
    stops: number;
    reloadResult: DaemonReload;
    /** Makes `reload` reject. */
    reloadError?: Error;
    /** Keeps `stop` pending until it settles. */
    holdStop?: Promise<void>;
  } = { reloads: 0, stops: 0, reloadResult: { ok: true, issues: [] } };
  const startDaemon = (options: DaemonOptions): Promise<DaemonStart> => {
    starts.push({ options, uid: user.uid });
    if (refusal !== undefined) return Promise.resolve(refusal);
    return Promise.resolve({
      ok: true,
      daemon: {
        reload: () => {
          daemon.reloads += 1;
          if (daemon.reloadError !== undefined) return Promise.reject(daemon.reloadError);
          return Promise.resolve(daemon.reloadResult);
        },
        stop: () => {
          daemon.stops += 1;
          return daemon.holdStop ?? Promise.resolve();
        },
      },
    });
  };

  const run = (): Promise<number> =>
    runCommand(
      {
        nodeVersion: '24.0.0',
        env: {},
        platform: 'linux',
        homeDir: '/home/ada',
        packageRoot: '/opt/app/node_modules/kapsle',
        kapsleVersion: '1.4.0',
        ...input,
      },
      {
        stdout: collect(),
        stderr: collect(),
        signals,
        directoriesFs,
        runUser: { fs: user, process: user },
        startDaemon,
      },
    );

  /** Runs until the daemon is up; `code` settles when the command ends. */
  const running = async () => {
    const state: { exit?: number } = {};
    const code = run().then((exit) => (state.exit = exit));
    await Promise.race([code, settle()]);
    expect(starts).toHaveLength(1);
    expect(state.exit).toBeUndefined();
    return { code, state };
  };

  return { run, running, signals, daemon, starts, user, directoriesFs, output: () => output };
}

/** The options the daemon was started with; the command is stopped again. */
async function started(setupOptions: Setup): Promise<DaemonOptions> {
  const world = setup(setupOptions);
  const { code } = await world.running();
  world.signals.emit('SIGTERM');
  await code;
  const [first] = world.starts;
  if (first === undefined) throw new Error('the daemon was not started');
  return first.options;
}

describe('the Node check', () => {
  it('[basics/01 §3.1] on an old Node it exits 1 naming the version, with nothing read or started', async () => {
    const world = setup({ mode: 'service', uid: 0, input: { nodeVersion: '22.11.0' } });

    await expect(world.run()).resolves.toBe(1);

    expect(world.output()).toContain('22.11.0');
    expect(world.directoriesFs.looked).toEqual([]);
    expect(world.user.calls).toEqual([]);
    expect(world.starts).toEqual([]);
  });
});

describe('what the daemon is started with', () => {
  it('[basics/01 §3.2] in service mode: the directories and roots of the table', async () => {
    const options = await started({ mode: 'service', uid: KAPSLE.uid });

    expect(resolve(options.configDir)).toBe('/etc/kapsle');
    expect(resolve(options.stateDir)).toBe(STATE);
    expect(resolve(options.builtInRoot)).toBe(
      '/usr/lib/kapsle/lib/node_modules/kapsle/node_modules',
    );
    expect(resolve(options.systemRoot ?? '')).toBe('/usr/lib/kapsle/plugins/node_modules');
    expect(options.kapsleVersion).toBe('1.4.0');
    expect(options.runtime.mode).toBe('service');
  });

  it('[basics/01 §3.2] in user mode: the directories of the table and no system root', async () => {
    const options = await started({});

    expect(resolve(options.configDir)).toBe('/home/ada/.config/kapsle');
    expect(resolve(options.stateDir)).toBe('/home/ada/.local/share/kapsle');
    expect(resolve(options.builtInRoot)).toBe('/opt/app/node_modules/kapsle/node_modules');
    expect(options.systemRoot).toBeUndefined();
    expect(options.kapsleVersion).toBe('1.4.0');
    expect(options.runtime.mode).toBe('user');
  });

  it.each(['service', 'user'] as const)(
    '[basics/01 §3.2] KAPSLE_RUNTIME_DIR reaches the daemon in %s mode',
    async (mode) => {
      const options = await started({
        mode,
        uid: KAPSLE.uid,
        input: { env: { KAPSLE_RUNTIME_DIR: '/tmp/k' } },
      });

      expect(options.runtime).toEqual({ mode, override: '/tmp/k' });
    },
  );

  it('[basics/01 §3.2] in user mode a missing config.yaml means dynamicConfig and bootstrap auto', async () => {
    const options = await started({});

    expect(options.staticDefault).toEqual(CONFFILE_CONTENT);
  });

  it('[basics/01 §3.2] in service mode there is no default, also in a KAPSLE_CONFIG_DIR without config.yaml', async () => {
    const options = await started({
      mode: 'service',
      uid: KAPSLE.uid,
      input: { env: { KAPSLE_CONFIG_DIR: '/srv/conf' } },
    });

    expect(resolve(options.configDir)).toBe('/srv/conf');
    expect(options.staticDefault).toBeUndefined();
  });
});

describe('a refused start', () => {
  it.each([
    ['config', { ok: false, kind: 'config', issues: [] }],
    [
      'runtime directory',
      { ok: false, kind: 'runtime-dir', path: '/tmp/k', reason: 'open-to-others' },
    ],
  ] as const)('[basics/01 §3.2] a refused %s makes `run` exit 1', async (_what, refusal) => {
    const world = setup({ refusal });

    await expect(world.run()).resolves.toBe(1);

    expect(world.starts).toHaveLength(1);
  });
});

describe('the user', () => {
  it('[basics/01 §3.4] started as root it has switched before the daemon reads anything', async () => {
    const world = setup({ mode: 'service', uid: 0 });

    const { code } = await world.running();

    expect(world.starts[0]?.uid).toBe(KAPSLE.uid);
    world.signals.emit('SIGTERM');
    await code;
  });

  it.each([
    ['another user starts it', { uid: 1000 }],
    ['the state directory is missing', { uid: 0, owner: null }],
  ])(
    '[basics/01 §3.4] when %s it exits 1 and the daemon is not started',
    async (_what, options) => {
      const world = setup({ mode: 'service', ...options });

      await expect(world.run()).resolves.toBe(1);

      expect(world.starts).toEqual([]);
      expect(world.output()).not.toBe('');
    },
  );

  it('[basics/01 §3.4] the owner is that of KAPSLE_STATE_DIR when it is set', async () => {
    const world = setup({
      mode: 'service',
      uid: 0,
      input: { env: { KAPSLE_STATE_DIR: '/srv/state' } },
    });
    world.user.put('/srv/state', { uid: 1500, gid: 1500 });

    const { code } = await world.running();

    expect(world.starts[0]?.uid).toBe(1500);
    world.signals.emit('SIGTERM');
    await code;
  });

  it('[basics/01 §3.5] running as root logs a warning at startup', async () => {
    const world = setup({ mode: 'service', uid: 0, owner: { uid: 0, gid: 0 } });

    const { code } = await world.running();

    expect(world.starts[0]?.uid).toBe(0);
    expect(world.output()).toMatch(/warn/i);
    expect(world.output()).toMatch(/\broot\b/i);
    world.signals.emit('SIGTERM');
    await code;
  });

  it('[basics/01 §3.5] after the switch to another user there is no such warning', async () => {
    const world = setup({ mode: 'service', uid: 0 });

    const { code } = await world.running();

    expect(world.output()).not.toMatch(/\broot\b/i);
    world.signals.emit('SIGTERM');
    await code;
  });
});

describe('signals', () => {
  it('[basics/01 §3.5] SIGHUP reloads each time and the daemon stays up', async () => {
    const world = setup();
    const { code, state } = await world.running();

    world.signals.emit('SIGHUP');
    await settle();
    world.signals.emit('SIGHUP');
    await settle();

    expect(world.daemon.reloads).toBe(2);
    expect(world.daemon.stops).toBe(0);
    expect(state.exit).toBeUndefined();
    world.signals.emit('SIGTERM');
    await code;
  });

  it('[basics/01 §3.5] a reload that is rejected leaves the daemon up', async () => {
    const world = setup();
    world.daemon.reloadResult = { ok: false, issues: [] };
    const { code, state } = await world.running();

    world.signals.emit('SIGHUP');
    await settle();

    expect(world.daemon.reloads).toBe(1);
    expect(state.exit).toBeUndefined();
    world.signals.emit('SIGTERM');
    await code;
  });

  it('[basics/01 §3.5] a reload that fails is logged and the daemon stays up', async () => {
    const world = setup();
    world.daemon.reloadError = new Error('the dynamic file is gone');
    const { code, state } = await world.running();

    world.signals.emit('SIGHUP');
    await settle();

    expect(world.output()).toContain('the dynamic file is gone');
    expect(world.daemon.stops).toBe(0);
    expect(state.exit).toBeUndefined();
    world.signals.emit('SIGHUP');
    await settle();
    expect(world.daemon.reloads).toBe(2);
    world.signals.emit('SIGTERM');
    await expect(code).resolves.toBe(0);
  });

  it.each(['SIGTERM', 'SIGINT'] as const)(
    '[basics/01 §3.5] %s stops the daemon and `run` exits 0 once it has stopped',
    async (signal) => {
      const world = setup();
      let release = (): void => undefined;
      world.daemon.holdStop = new Promise<void>((done) => {
        release = done;
      });
      const { code, state } = await world.running();

      world.signals.emit(signal);
      await settle();
      expect(world.daemon.stops).toBe(1);
      expect(state.exit).toBeUndefined();
      release();

      await expect(code).resolves.toBe(0);
    },
  );
});
