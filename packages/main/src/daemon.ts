import type { Issue } from '@kapsle/module-sdk';

import type { AssemblePluginsInput } from './assemble-plugins.js';
import type { LogSinksDeps } from './log-sinks.js';
import type { RunnerFactory, RunnerFactoryOptions } from './runner-factory.js';
import type { RuntimeDirOptions, RuntimeDirResult } from './runtime-dir.js';

/** Where the daemon starts from (basics/01 §3.2). `stateDir` also holds `config.dynamic.yaml`. */
export interface DaemonOptions extends AssemblePluginsInput {
  /** Holds `config.yaml`. */
  readonly configDir: string;
  readonly runtime: RuntimeDirOptions;
}

/** What `startDaemon` needs from outside; the defaults are the real ones (basics/03 §1.1.6). */
export interface DaemonDeps extends LogSinksDeps {
  /** Default: `createRunnerFactory`. */
  readonly createRunnerFactory?: (options: RunnerFactoryOptions) => RunnerFactory;
}

/** A started daemon. */
export interface Daemon {
  /**
   * Stops the apis, then the drivers, then `kv` (02 §8), failed instances too. Resolves when all
   * have stopped and the log is written out.
   */
  stop(): Promise<void>;
}

/** Why the daemon did not start. Nothing is spawned then. */
export type DaemonStart =
  | { readonly ok: true; readonly daemon: Daemon }
  /** A static or built-in entry, or the static file itself, has an issue (02 §7). */
  | { readonly ok: false; readonly kind: 'config'; readonly issues: readonly Issue[] }
  /** The runtime directory is refused (basics/01 §3.2). */
  | {
      readonly ok: false;
      readonly kind: 'runtime-dir';
      readonly path: string;
      readonly reason: Extract<RuntimeDirResult, { ok: false }>['kind'];
    };

/**
 * Starts the daemon: steps 1–6 of 02 §7, with logging from before step 1 (07 §3.3.1).
 *
 * Resolves once every `configure` and `start` has settled; one that rejects or is late leaves that
 * instance `failed` and the daemon up. The cause of a failed start is logged.
 *
 * Rejects when a built-in package has a problem (04 §7).
 */
export function startDaemon(options: DaemonOptions, deps: DaemonDeps = {}): Promise<DaemonStart> {
  return Promise.reject(new Error('NotImplemented: startDaemon', { cause: { options, deps } }));
}
