import type { Writable } from 'node:stream';

import type { DaemonDeps, DaemonOptions, DaemonStart } from './daemon.js';
import type { DirectoriesFs } from './directories.js';
import type { Environment } from './environment.js';
import type { RunUserDeps } from './run-user.js';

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
export function runCommand(input: RunCommandInput, deps?: RunCommandDeps): Promise<number> {
  return Promise.reject(new Error('NotImplemented: runCommand', { cause: [input, deps] }));
}
