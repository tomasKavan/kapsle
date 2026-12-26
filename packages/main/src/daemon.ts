import { join } from 'node:path';
import { createPluginRegistry, SystemClock, systemCalendar } from '@kapsle/module-sdk';
import type { CalendarClock, Issue, Logger, PluginRegistry } from '@kapsle/module-sdk';

import { adoptDynamicFile } from './adopt-dynamic-file.js';
import { assemblePlugins, type AssemblePluginsInput } from './assemble-plugins.js';
import { checkInstances } from './check-instances.js';
import {
  reloadDaemon,
  type CheckedFiles,
  type DaemonReload,
  type ReloadSteps,
  type RunningDaemon,
  type Spawned,
} from './daemon-reload.js';
import { hostKits } from './host-kits.js';
import { KV, linkInstances, privateLinks, type LinkedInstance } from './link-instances.js';
import { createLogSinks, type LogSinks, type LogSinksDeps } from './log-sinks.js';
import type { LoggingConfig, MainConfig } from './main-config.js';
import { createMainControl } from './main-control.js';
import { mergeConfig } from './merge-config.js';
import { promoteGeneration } from './promote-generation.js';
import { readConfigFiles, type ConfigContents } from './read-config.js';
import { readSecrets } from './read-secrets.js';
import type { InstanceKey } from './reload-plan.js';
import {
  createRunnerFactory,
  type RunnerFactory,
  type RunnerFactoryOptions,
} from './runner-factory.js';
import type { Runner } from './runner.js';
import { prepareRuntimeDir, type RuntimeDirOptions, type RuntimeDirResult } from './runtime-dir.js';
import type { Secrets } from './secrets.js';
import { dynamicPath, secretsPath } from './state-files.js';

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
  /** Dates `since` of the instances reading (03 §2.3). Default: `systemCalendar`. */
  readonly calendar?: CalendarClock;
  /**
   * Ends the process, the last act of `MainControl.restartDaemon` (04 §9.4). Default: exit code 0.
   */
  readonly exit?: () => void;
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

async function boot(
  options: DaemonOptions,
  deps: DaemonDeps,
  sinks: LogSinks,
): Promise<DaemonStart> {
  const { log } = sinks;
  const warn: Logger['warn'] = (msg, fields) => {
    log.warn(msg, fields);
  };
  // step 1, once: a reload keeps this manifest (02 §7.1)
  await promoteGeneration({ stateDir: options.stateDir, log, calendar: systemCalendar });
  const assembly = await assemblePlugins(options);
  logIssues(assembly.issues, warn);
  for (const pkg of assembly.packages) {
    if (pkg.status === 'active' || pkg.status === 'disabled') continue;
    log.warn('plugin package not loaded', { package: pkg.name, reason: pkg.detail });
  }
  const registry = createPluginRegistry(assembly.manifest, hostKits);
  const config = await checkFiles(options, registry, log, {
    onChecked: async ({ logging }) => {
      if (logging !== undefined) await applyLogging(sinks, logging);
    },
  });
  if (!config.ok) return { ok: false, kind: 'config', issues: config.issues };
  // what is left out of the dynamic file (02 §7)
  logIssues(config.issues, warn);

  const runtime = await prepareRuntimeDir(options.runtime);
  if (!runtime.ok) {
    const { path, kind: reason } = runtime;
    log.fatal('the runtime directory is refused', undefined, { path, reason });
    return { ok: false, kind: 'runtime-dir', path, reason };
  }

  const factory = (deps.createRunnerFactory ?? createRunnerFactory)({
    runtimeDir: runtime.path,
    stateDir: options.stateDir,
    clock: new SystemClock(),
    sinks,
    mainControl: createMainControl(),
  });
  const spawn: ReloadSteps['spawn'] = (kind, id, instance, daemonLogFile, privates) => {
    const { module, type, run, links, config: decoded } = instance;
    const runner = factory.spawn(module, kind, id, type, run, links, assembly.manifest);
    if (daemonLogFile !== undefined) runner.setDaemonLogFile(daemonLogFile);
    if (privates.length > 0) runner.setPrivateLinks(privates);
    return { runner, config: decoded };
  };
  const spawnAll = (
    kind: 'driver' | 'api',
    entries: Readonly<Record<string, LinkedInstance>>,
  ): [InstanceKey, Spawned][] =>
    Object.entries(entries).map(([id, instance]) => [
      `${kind}s.${id}`,
      spawn(
        kind,
        id,
        instance,
        config.main.logging?.file,
        kind === 'api' ? privateLinks(instance, config.drivers) : [],
      ),
    ]);
  const spawned = [...spawnAll('driver', config.drivers), ...spawnAll('api', config.apis)];
  await bringUp(
    spawned.map(([, instance]) => instance),
    log,
  );

  const running: RunningDaemon = {
    dynamicConfig: config.main.dynamicConfig,
    config,
    runners: new Map(spawned.map(([key, { runner }]) => [key, runner])),
  };
  const reload = (): Promise<DaemonReload> =>
    reloadDaemon(running, {
      registry,
      log,
      checkFiles: (dynamicConfig) => checkFiles(options, registry, log, { dynamicConfig }),
      report: (issues, accepted) => {
        logIssues(issues, accepted ? warn : errorLine(log));
      },
      // without the key the settings are again those of before the config was read (07 §3.3.1)
      applyLogging: ({ logging }) =>
        applyLogging(sinks, logging ?? { level: 'info', pretty: false }),
      spawn,
      bringUp: (instances) => bringUp(instances, log),
    });

  const shutDown = async (): Promise<void> => {
    const runners = [...running.runners.values()];
    // apis, then drivers, `kv` last (02 §8)
    await stopAll(
      runners.filter(({ kind }) => kind === 'api'),
      log,
    );
    await stopAll(
      runners.filter((runner) => runner.kind === 'driver' && !isKv(runner)),
      log,
    );
    await stopAll(runners.filter(isKv), log);
    await sinks.close();
  };
  return { ok: true, daemon: serialized(reload, shutDown) };
}

/** A reload and the stop never interleave: each waits for the calls before it. */
function serialized(reload: () => Promise<DaemonReload>, stop: () => Promise<void>): Daemon {
  let last: Promise<unknown> = Promise.resolve();
  let stopped: Promise<void> | undefined;
  const settled = (): void => undefined;
  return {
    reload: () => {
      if (stopped !== undefined) return Promise.reject(new Error('the daemon is stopping'));
      const result = last.then(reload);
      last = result.then(settled, settled);
      return result;
    },
    stop: () => (stopped ??= last.then(stop)),
  };
}

type CheckedConfig =
  | ({ readonly ok: true } & CheckedFiles)
  | { readonly ok: false; readonly issues: readonly Issue[] };

/**
 * Steps 2–5 of 02 §7. Logs the issues of a failed check; those of an accepted one are the caller's.
 * A hand edit of the dynamic file is stored first, whatever the checks then say (03 §5.1).
 *
 * `dynamicConfig` replaces the static file's key. `onChecked` runs after step 4.
 */
async function checkFiles(
  { stateDir, configDir }: DaemonOptions,
  registry: PluginRegistry,
  log: Logger,
  {
    dynamicConfig,
    onChecked,
  }: {
    readonly dynamicConfig?: boolean;
    readonly onChecked?: (main: MainConfig) => Promise<void>;
  },
): Promise<CheckedConfig> {
  const failed = (issues: readonly Issue[]): CheckedConfig => {
    logIssues(issues, errorLine(log));
    return { ok: false, issues };
  };

  const files = {
    staticFile: join(configDir, 'config.yaml'),
    dynamicFile: dynamicPath(stateDir),
  };
  const read = await readConfigFiles(files, dynamicConfig);
  if (!read.ok) return failed(read.issues);
  let { contents } = read;
  let merged = mergeConfig(contents);
  if (!merged.ok) return failed(merged.issues);
  const adopted = await adopt(contents, stateDir, merged.main.keepRevisions, registry, log);
  if (adopted !== contents) {
    contents = adopted;
    merged = mergeConfig(contents);
    if (!merged.ok) return failed(merged.issues);
  }
  const secrets = contents.dynamic.state === 'off' ? {} : await storedSecrets(stateDir, log);
  const checked = await checkInstances({ config: merged, registry, log, secrets });
  if (!checked.ok) return failed(checked.issues);
  await onChecked?.(merged.main);

  const linked = linkInstances(checked);
  if (!linked.ok) return failed(linked.issues);
  const { dynamic } = contents;
  return {
    ok: true,
    main: merged.main,
    drivers: linked.drivers,
    apis: linked.apis,
    issues: linked.issues,
    dynamic: dynamic.state === 'read' ? dynamic.content : undefined,
  };
}

/** `contents` with what the dynamic file holds after `adoptDynamicFile`; itself when unchanged. */
async function adopt(
  contents: ConfigContents,
  stateDir: string,
  keepRevisions: number,
  registry: PluginRegistry,
  log: Logger,
): Promise<ConfigContents> {
  const { dynamic } = contents;
  if (dynamic.state !== 'read') return contents;
  const { content } = dynamic;
  const adopted = await adoptDynamicFile({ stateDir, keepRevisions, content, registry });
  if (!adopted.ok) {
    log.error('the hand edit is not stored: the secrets file cannot be read', undefined, {
      path: secretsPath(stateDir),
    });
    return contents;
  }
  if (adopted.content === content) return contents;
  return { ...contents, dynamic: { state: 'read', content: adopted.content } };
}

/** A secrets file that does not parse gives no values: its refs are `sensitive-missing`. */
async function storedSecrets(stateDir: string, log: Logger): Promise<Secrets> {
  const path = secretsPath(stateDir);
  const read = await readSecrets(path);
  if (read.ok) return read.secrets;
  log.error('the secrets file cannot be read', undefined, { path });
  return {};
}

const errorLine =
  (log: Logger): Logger['warn'] =>
  (msg, fields) => {
    log.error(msg, undefined, fields);
  };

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

const isKv = ({ kind, id }: Runner<unknown>): boolean => kind === 'driver' && id === KV;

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

  for (const instance of instances.filter(({ runner }) => isKv(runner))) await configure(instance);
  await Promise.all(instances.filter(({ runner }) => !isKv(runner)).map(configure));
  await Promise.all(
    instances
      .filter((instance) => !failed.has(instance))
      .map((instance) => attempt(instance, 'start', () => instance.runner.start())),
  );
}

async function stopAll(runners: readonly Runner<unknown>[], log: Logger): Promise<void> {
  await Promise.all(
    runners.map(async (runner) => {
      try {
        await runner.stop();
      } catch (error) {
        log.error('stop failed', error, { instanceId: runner.id, kind: runner.kind });
      }
    }),
  );
}
