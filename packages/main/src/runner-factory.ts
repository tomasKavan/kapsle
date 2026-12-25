import type { Clock, DriverId, InstanceKind, Manifest, ModuleDescriptor } from '@kapsle/module-sdk';

import type { LinkDeps } from './link-net.js';
import type { LogSinks } from './log-sinks.js';
import type { Placement } from './placement.js';
import type { Runner } from './runner.js';
import type { WorkerHandle } from './worker-handle.js';

/** Makes the runner of each instance (02 §8). */
export interface RunnerFactory {
  /**
   * Starts the thread or process of one instance and watches it for a crash (05 §12).
   *
   * @param type the instance's `type`, resolved again inside the thread or process
   * @param links resolved before the spawn (05 §9)
   * @param manifest the whole plugin manifest (04 §6.1)
   */
  spawn<Config>(
    descriptor: ModuleDescriptor<Config>,
    kind: InstanceKind,
    id: string,
    type: string,
    placement: Placement,
    links: readonly DriverId[],
    manifest: Manifest,
  ): Runner<Config>;
}

/** Options of `createRunnerFactory`. */
export interface RunnerFactoryOptions {
  /** Holds the sockets, see `linkSocketPath`. */
  readonly runtimeDir: string;
  /** Times the limits of 02 §8 and 05 §12. */
  readonly clock: Clock;
  /** `log` is `main`'s own; `write` takes the lines of the instances. */
  readonly sinks: Pick<LogSinks, 'log' | 'write'>;
}

/** What the runners need from outside (basics/03 §1.1.6). `net` frees a crashed driver's socket. */
export interface RunnerDeps extends LinkDeps {
  /** Default: `createWorkerHandle`. */
  readonly host?: (placement: Placement) => WorkerHandle;
}

/** The `RunnerFactory` of the daemon. */
export function createRunnerFactory(
  options: RunnerFactoryOptions,
  deps: RunnerDeps = {},
): RunnerFactory {
  throw new Error(
    `NotImplemented: createRunnerFactory(${options.runtimeDir}, ${typeof deps.host})`,
  );
}
