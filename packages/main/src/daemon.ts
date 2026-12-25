import { join } from 'node:path';
import { createPluginRegistry, SystemClock } from '@kapsle/module-sdk';
import type { Issue, Logger, Manifest } from '@kapsle/module-sdk';

import { assemblePlugins, type AssemblePluginsInput } from './assemble-plugins.js';
import { checkInstances } from './check-instances.js';
import { reloadDaemon, type DaemonReload } from './daemon-reload.js';
import { hostKits } from './host-kits.js';
import { KV, linkInstances, type LinkedInstance } from './link-instances.js';
import { createLogSinks, type LogSinks, type LogSinksDeps } from './log-sinks.js';
import type { LoggingConfig } from './main-config.js';
import { mergeConfig } from './merge-config.js';
import { promoteGeneration } from './promote-generation.js';
import { readConfig } from './read-config.js';
import {
  createRunnerFactory,
  type RunnerFactory,
  type RunnerFactoryOptions,
} from './runner-factory.js';
import type { Runner } from './runner.js';
import { prepareRuntimeDir, type RuntimeDirOptions, type RuntimeDirResult } from './runtime-dir.js';
import { systemCalendar } from './system-calendar.js';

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
   * Reads the files again and applies the difference: steps 2–5 of 02 §7, then prepare and commit
   * (02 §7.1). Resolves once every commit has settled. A config that fails a check is a value, not
   * a rejection.
   */
  reload(): Promise<DaemonReload>;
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
export async function startDaemon(
  options: DaemonOptions,
  deps: DaemonDeps = {},
): Promise<DaemonStart> {
  // before step 1: stdout only, level `info` (07 §3.3.1)
  const sinks = createLogSinks(deps);
  try {
    const result = await boot(options, deps, sinks);
    if (!result.ok) await sinks.close();
    return result;
  } catch (error) {
    sinks.log.fatal('the daemon did not start', error);
    await sinks.close();
    throw error;
  }
}

/** An instance that has its runner. */
interface Spawned {
  readonly runner: Runner<unknown>;
  readonly config: unknown;
}

async function boot(
  options: DaemonOptions,
  deps: DaemonDeps,
  sinks: LogSinks,
): Promise<DaemonStart> {
  const { log } = sinks;
  const config = await loadConfig(options, sinks);
  if (!config.ok) return { ok: false, kind: 'config', issues: config.issues };

  const runtime = await prepareRuntimeDir(options.runtime);
  if (!runtime.ok) {
    const { path, kind: reason } = runtime;
    log.fatal('the runtime directory is refused', undefined, { path, reason });
    return { ok: false, kind: 'runtime-dir', path, reason };
  }

  const factory = (deps.createRunnerFactory ?? createRunnerFactory)({
    runtimeDir: runtime.path,
    clock: new SystemClock(),
    sinks,
  });
  const spawn = (
    kind: 'driver' | 'api',
    entries: Readonly<Record<string, LinkedInstance>>,
  ): Spawned[] =>
    Object.entries(entries).map(([id, { module, type, run, links, config: decoded }]) => ({
      runner: factory.spawn(module, kind, id, type, run, links, config.manifest),
      config: decoded,
    }));
  const drivers = spawn('driver', config.drivers);
  const apis = spawn('api', config.apis);
  await bringUp([...drivers, ...apis], log);

  const shutDown = async (): Promise<void> => {
    // apis, then drivers, `kv` last (02 §8)
    await stopAll(apis, log);
    await stopAll(
      drivers.filter((instance) => !isKv(instance)),
      log,
    );
    await stopAll(drivers.filter(isKv), log);
    await sinks.close();
  };
  let stopped: Promise<void> | undefined;
  return { ok: true, daemon: { reload: reloadDaemon, stop: () => (stopped ??= shutDown()) } };
}

type LoadedConfig =
  | {
      readonly ok: true;
      readonly manifest: Manifest;
      readonly drivers: Readonly<Record<string, LinkedInstance>>;
      readonly apis: Readonly<Record<string, LinkedInstance>>;
    }
  | { readonly ok: false; readonly issues: readonly Issue[] };

/** Steps 1–5 of 02 §7. Logs every issue, and applies `main.logging` after step 4. */
async function loadConfig(options: DaemonOptions, sinks: LogSinks): Promise<LoadedConfig> {
  const { log } = sinks;
  const { stateDir, configDir } = options;
  const failed = (issues: readonly Issue[]): LoadedConfig => {
    logIssues(issues, (msg, fields) => {
      log.error(msg, undefined, fields);
    });
    return { ok: false, issues };
  };
  const warn: Logger['warn'] = (msg, fields) => {
    log.warn(msg, fields);
  };

  await promoteGeneration({ stateDir, log, calendar: systemCalendar });
  const assembly = await assemblePlugins(options);
  logIssues(assembly.issues, warn);
  for (const pkg of assembly.packages) {
    if (pkg.status === 'active' || pkg.status === 'disabled') continue;
    log.warn('plugin package not loaded', { package: pkg.name, reason: pkg.detail });
  }

  const read = await readConfig({
    staticFile: join(configDir, 'config.yaml'),
    dynamicFile: join(stateDir, 'config.dynamic.yaml'),
  });
  if (!read.ok) return failed(read.issues);
  const merged = mergeConfig(read.contents);
  if (!merged.ok) return failed(merged.issues);
  const registry = createPluginRegistry(assembly.manifest, hostKits);
  const checked = await checkInstances({ config: merged, registry, log });
  if (!checked.ok) return failed(checked.issues);
  if (merged.main.logging !== undefined) await applyLogging(sinks, merged.main.logging);

  const linked = linkInstances(checked);
  if (!linked.ok) return failed(linked.issues);
  // what is left out of the dynamic file (02 §7)
  logIssues(linked.issues, warn);
  return { ok: true, manifest: assembly.manifest, drivers: linked.drivers, apis: linked.apis };
}

function logIssues(issues: readonly Issue[], write: Logger['warn']): void {
  for (const { path, code, rule, message } of issues) {
    write('config issue', {
      path,
      code,
      ...(rule === undefined ? {} : { rule }),
      issue: message,
    });
  }
}

/** A log file that cannot be opened does not stop the daemon: stdout is always there (07 §3.3). */
async function applyLogging(sinks: LogSinks, { file, ...settings }: LoggingConfig): Promise<void> {
  try {
    await sinks.reconfigure({ ...settings, ...(file === undefined ? {} : { file }) });
  } catch (error) {
    await sinks.reconfigure(settings);
    sinks.log.error('log file not opened', error, { path: file });
  }
}

const isKv = ({ runner }: Spawned): boolean => runner.kind === 'driver' && runner.id === KV;

/** The passes after the spawns (02 §7 step 6). An instance not configured is not started. */
async function bringUp(instances: readonly Spawned[], log: Logger): Promise<void> {
  const failed = new Set<Spawned>();
  const attempt = async (
    instance: Spawned,
    method: 'configure' | 'start',
    run: () => Promise<void>,
  ): Promise<void> => {
    try {
      await run();
    } catch (error) {
      failed.add(instance);
      const { kind, id } = instance.runner;
      log.error(`${method} failed`, error, { instanceId: id, kind });
    }
  };
  const configure = (instance: Spawned): Promise<void> =>
    attempt(instance, 'configure', () => instance.runner.configure(instance.config));

  for (const instance of instances.filter(isKv)) await configure(instance);
  await Promise.all(instances.filter((instance) => !isKv(instance)).map(configure));
  await Promise.all(
    instances
      .filter((instance) => !failed.has(instance))
      .map((instance) => attempt(instance, 'start', () => instance.runner.start())),
  );
}

async function stopAll(instances: readonly Spawned[], log: Logger): Promise<void> {
  await Promise.all(
    instances.map(async ({ runner }) => {
      try {
        await runner.stop();
      } catch (error) {
        log.error('stop failed', error, { instanceId: runner.id, kind: runner.kind });
      }
    }),
  );
}
