import type {
  Clock,
  DriverId,
  InstanceKind,
  MainControl,
  Manifest,
  ManifestEntry,
  ModuleDescriptor,
} from '@kapsle/module-sdk';

import { createWorkerHandle } from './create-worker-handle.js';
import { HostedRunner } from './hosted-runner.js';
import type { LinkDeps } from './link-net.js';
import { linkUnixNet } from './link-unix-net.js';
import type { LogSinks } from './log-sinks.js';
import type { Placement } from './placement.js';
import type { SpawnMessage } from './runner-messages.js';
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
  /** `ctx.stateDir` of every instance (05 §10). */
  readonly stateDir: string;
  /** `ctx.configDir` of every instance (05 §10). */
  readonly configDir: string;
  /** Times the limits of 02 §8 and 05 §12. */
  readonly clock: Clock;
  /** `log` is `main`'s own; `write` takes the lines of the instances. */
  readonly sinks: Pick<LogSinks, 'log' | 'write'>;
  /**
   * `ctx.mainControl` of the driver `main`, carried over its runner's channel (02 §8). No other
   * instance gets it.
   */
  readonly mainControl?: MainControl;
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
  const { runtimeDir, stateDir, configDir, clock, sinks } = options;
  const host = deps.host ?? createWorkerHandle;
  const net = deps.net ?? linkUnixNet;
  return {
    spawn: <Config>(
      descriptor: ModuleDescriptor<Config>,
      kind: InstanceKind,
      id: string,
      type: string,
      placement: Placement,
      links: readonly DriverId[],
      manifest: Manifest,
    ) =>
      new HostedRunner<Config>({
        descriptor,
        placement,
        host: () => host(placement),
        clock,
        sinks,
        net,
        // no other instance gets it (02 §8)
        ...(kind === 'driver' && id === 'main' && options.mainControl !== undefined
          ? { mainControl: options.mainControl }
          : {}),
        spawn: {
          kind,
          type,
          id,
          links: [...links],
          manifest: plainManifest(manifest),
          runtimeDir,
          stateDir,
          configDir,
        },
      }),
  };
}

/** A `Manifest` as it crosses, see `spawnMessage`. */
function plainManifest({ kinds, plugins }: Manifest): SpawnMessage['manifest'] {
  const copy = (entries: ReadonlyMap<string, ManifestEntry>) =>
    [...entries].map(([name, entry]): [string, ManifestEntry] => [name, { ...entry }]);
  return {
    kinds: copy(kinds),
    plugins: [...plugins].map(([kind, ids]) => [kind, copy(ids)]),
  };
}
