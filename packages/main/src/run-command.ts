import type { Writable } from 'node:stream';
import type { Value } from '@kapsle/module-sdk';

import {
  startDaemon,
  type Daemon,
  type DaemonDeps,
  type DaemonOptions,
  type DaemonStart,
} from './daemon.js';
import { deepFreeze } from './deep-freeze.js';
import { chooseDirectories, type Directories, type DirectoriesFs } from './directories.js';
import type { Environment } from './environment.js';
import { createLogSinks, type LogSinks } from './log-sinks.js';
import { checkNodeVersion } from './node-version.js';
import { takeRunUser, type RunUserDeps, type RunUserResult } from './run-user.js';

/** What `kapsle run` was started with. */
export interface RunCommandInput {
  /** As `process.versions.node` gives it. */
  readonly nodeVersion: string;
  /** The `KAPSLE_*` variables of basics/01 §3.2 are read. */
  readonly env: Environment;
  readonly platform: NodeJS.Platform;
  readonly homeDir: string;
  /** Where `kapsle` is installed: the directory of its `package.json`. */
  readonly packageRoot: string;
  /** The release (04 §3). */
  readonly kapsleVersion: string;
}

/** Where the signals come from; `process` is one. */
export interface SignalSource {
  on(signal: 'SIGHUP' | 'SIGINT' | 'SIGTERM', listener: () => void): unknown;
}

/** What `runCommand` needs from outside; the defaults are the real ones (basics/03 §1.1.6). */
export interface RunCommandDeps extends DaemonDeps {
  /** Where a refusal to run is told. Default: the process's stderr. */
  readonly stderr?: Writable;
  /** Default: `process`. */
  readonly signals?: SignalSource;
  /** Default: the real file system. */
  readonly directoriesFs?: DirectoriesFs;
  readonly runUser?: RunUserDeps;
  /** Default: `startDaemon`. */
  readonly startDaemon?: (options: DaemonOptions, deps: DaemonDeps) => Promise<DaemonStart>;
}

/**
 * `kapsle run` (basics/01 §3.4): checks Node, chooses the directories, takes the user, then runs the
 * daemon. SIGHUP reloads it (02 §7.1); SIGTERM and SIGINT stop it (02 §8).
 *
 * @returns the exit code, once the daemon has stopped: `0`, or `1` when it was not started
 */
export async function runCommand(
  input: RunCommandInput,
  deps: RunCommandDeps = {},
): Promise<number> {
  const stderr = deps.stderr ?? process.stderr;
  const refuse = (message: string): number => {
    stderr.write(`kapsle: ${message}\n`);
    return 1;
  };
  const node = checkNodeVersion(input.nodeVersion);
  if (!node.ok) return refuse(node.message);

  const directories = await chooseDirectories(input, deps.directoriesFs);
  const user = await takeRunUser(directories, deps.runUser);
  if (!user.ok) return refuse(refusal(user));

  // stdout only, as the daemon logs before it has read the config (07 §3.3.1)
  const sinks = createLogSinks(deps);
  if (user.uid === 0) sinks.log.warn('the daemon runs as root');
  try {
    return await serve(daemonOptions(input, directories), deps, sinks);
  } finally {
    await sinks.close();
  }
}

/** Starts the daemon and resolves with the exit code once it has stopped. */
async function serve(
  options: DaemonOptions,
  deps: RunCommandDeps,
  { log }: LogSinks,
): Promise<number> {
  const signals = deps.signals ?? process;
  let stopping = false;
  let askStop: () => void = () => undefined;
  const stopAsked = new Promise<void>((resolve) => {
    askStop = () => {
      stopping = true;
      resolve();
    };
  });
  let markStarted: (daemon: Daemon) => void = () => undefined;
  const started = new Promise<Daemon>((resolve) => {
    markStarted = resolve;
  });
  // before the start: a signal that arrives during it must neither kill the process nor be lost
  signals.on('SIGTERM', askStop);
  signals.on('SIGINT', askStop);
  signals.on('SIGHUP', () => {
    void started
      .then(async (daemon) => {
        if (!stopping) await daemon.reload();
      })
      .catch((error: unknown) => {
        log.error('the reload failed', error);
      });
  });

  // signal listeners do not keep the event loop alive; the delay is the longest a timer takes
  const alive = setInterval(() => undefined, 2 ** 31 - 1);
  try {
    const result = await (deps.startDaemon ?? startDaemon)(options, deps);
    // the daemon has logged why
    if (!result.ok) return 1;
    markStarted(result.daemon);
    await stopAsked;
    await result.daemon.stop();
    return 0;
  } finally {
    clearInterval(alive);
  }
}

/** What a missing `config.yaml` means in user mode: the lines of the conffile (basics/01 §3.3.1). */
const USER_STATIC_DEFAULT: Value = deepFreeze({
  main: { dynamicConfig: true, bootstrap: { enabled: 'auto' } },
});

function daemonOptions(input: RunCommandInput, directories: Directories): DaemonOptions {
  const { mode, configDir, stateDir, builtInRoot, systemRoot } = directories;
  const override = input.env['KAPSLE_RUNTIME_DIR'];
  return {
    configDir,
    stateDir,
    builtInRoot,
    ...(systemRoot === undefined ? {} : { systemRoot }),
    kapsleVersion: input.kapsleVersion,
    runtime: { mode, ...(override === undefined ? {} : { override }) },
    ...(mode === 'user' ? { staticDefault: USER_STATIC_DEFAULT } : {}),
  };
}

function refusal(result: Extract<RunUserResult, { ok: false }>): string {
  switch (result.kind) {
    case 'no-state-dir':
      return `the state directory ${result.path} is missing`;
    case 'other-user':
      return `run it as user ${String(result.owner)}, the owner of ${result.path}, or as root`;
  }
}
