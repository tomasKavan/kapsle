import type { DriverId, InstanceKind } from '@kapsle/module-sdk';

import type { Placement } from './placement.js';

/** The state of a `Runner` (02 §8). */
export type RunnerState = 'not-started' | 'running' | 'stopping' | 'stopped' | 'failed';

/** All `main` calls of one running instance, wherever it is placed (02 §8). */
export interface Runner<Config> {
  readonly kind: InstanceKind;
  readonly id: string;
  readonly placement: Placement;
  readonly state: RunnerState;
  /**
   * Why `state` is `failed`: the call or the loss, then the cause, as `start: EADDRINUSE …`.
   * `undefined` in every other state.
   */
  readonly lastError: string | undefined;
  /** The process of a `child_process` instance while it runs. */
  readonly pid: number | undefined;
  /** The thread of a `worker_thread` instance while it runs. */
  readonly threadId: number | undefined;
  /** `cb` runs after each change of `state`, a loss that no call asked for too. */
  onStateChange(cb: () => void): void;
  /**
   * `createInstance(ctx)`, then `instance.configure(config)`. Rejects, and leaves the state `failed`,
   * when that rejects or takes over 30 s. The thread or process stays for a retry or a `stop()`.
   */
  configure(config: Config): Promise<void>;
  /** `instance.start()`, with the limit and the failure of `configure`. No-op while `running`. */
  start(): Promise<void>;
  /** The prepare step of a reload (02 §7.1): closes what `links`, the whole new list, no longer holds. */
  prepareReload(config: Config, links: readonly DriverId[]): Promise<void>;
  /** The commit step of a reload: opens what is new, then reloads the instance. */
  commitReload(config: Config, links: readonly DriverId[]): Promise<void>;
  /** A reload of the links alone: `prepare` closes the dropped ones, `commit` opens the new ones. */
  relink(links: readonly DriverId[], phase: 'prepare' | 'commit'): Promise<void>;
  /**
   * What `ctx.daemonLogFile()` of the instance answers from now on (05 §10). No lifecycle call: no
   * reply, no change of `state`. Does nothing on a stopped or lost instance.
   */
  setDaemonLogFile(path: string | undefined): void;
  /**
   * The links with `private: true` in `links()` of the instance from now on (05 §4), the whole
   * list. No lifecycle call: no reply, no change of `state`. Does nothing on a stopped or lost
   * instance.
   */
  setPrivateLinks(drivers: readonly DriverId[]): void;
  /**
   * `instance.drain()`, then `instance.stop()`, with 3 s each; an overrun terminates the thread or
   * process. Resolves without doing anything when stopping or stopped.
   */
  stop(): Promise<void>;
}
