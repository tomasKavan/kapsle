import { join } from 'node:path';
import { createPluginRegistry, SystemClock, systemCalendar } from '@kapsle/module-sdk';
import type {
  ApplyResult,
  CalendarClock,
  InstanceKey,
  Issue,
  Logger,
  MainControl,
  PluginRegistry,
  Value,
} from '@kapsle/module-sdk';

import { adoptDynamicFile, type AdoptDynamicFileInput } from './adopt-dynamic-file.js';
import { assemblePlugins, type AssemblePluginsInput } from './assemble-plugins.js';
import { checkSkeleton } from './check-skeleton.js';
import { checkContents, storedSecrets, type CheckedConfig } from './check-contents.js';
import { ControlState } from './control-state.js';
import { checkCandidate, writeCandidate, type ApplyDeps } from './daemon-apply.js';
import {
  reloadDaemon,
  targetsOf,
  type DaemonReload,
  type LastRead,
  type ReloadSteps,
  type RunningDaemon,
  type Spawned,
} from './daemon-reload.js';
import { hostKits } from './host-kits.js';
import { KV, privateLinks, type LinkedInstance } from './link-instances.js';
import { createLogSinks, type LogSinks, type LogSinksDeps } from './log-sinks.js';
import type { LoggingConfig, MainConfig } from './main-config.js';
import { createMainControl } from './main-control.js';
import { mergeConfig } from './merge-config.js';
import { moveSensitive, type MoveSensitive } from './move-sensitive.js';
import { pluginsDrift } from './plugins-drift.js';
import { promoteGeneration } from './promote-generation.js';
import { readHandEdit } from './read-hand-edit.js';
import { readConfigFiles, type ConfigContents } from './read-config.js';
import { ruleIssue } from './rule-issue.js';
import {
  createRunnerFactory,
  type RunnerFactory,
  type RunnerFactoryOptions,
} from './runner-factory.js';
import type { Runner } from './runner.js';
import { prepareRuntimeDir, type RuntimeDirOptions, type RuntimeDirResult } from './runtime-dir.js';
import { dynamicPath, secretsPath } from './state-files.js';

/** Where the daemon starts from (basics/01 §3.2). `stateDir` also holds `config.dynamic.yaml`. */
export interface DaemonOptions extends AssemblePluginsInput {
  /** Holds `config.yaml`. */
  readonly configDir: string;
  readonly runtime: RuntimeDirOptions;
  /** What a missing `config.yaml` reads as (basics/01 §3.2). Left out: it is an issue. */
  readonly staticDefault?: Value;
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
  // replaced as soon as the files are read; the daemon does not start when they cannot be
  let read: LastRead = { staticContent: {}, dynamic: undefined, revision: 0 };
  // a move of newly `sensitive` values that failed: a reload repeats it (03 §4)
  let failedMove: { readonly unmoved: readonly number[] } | undefined;
  const noteMove = (moved: MoveSensitive, before: Value | undefined): void => {
    // a dynamic file that does not parse still has its values to move, once it does
    const unread = before === undefined && failedMove !== undefined;
    if (!moved.ok) failedMove = { unmoved: moved.unmoved };
    else failedMove = unread ? { unmoved: [] } : undefined;
  };
  const config = await checkFiles(options, registry, log, {
    move: true,
    onMoved: noteMove,
    onRead: (files) => {
      read = files;
    },
    onChecked: async ({ logging }) => {
      if (logging !== undefined) await applyLogging(sinks, logging);
    },
  });
  if (!config.ok) return { ok: false, kind: 'config', issues: config.issues };
  // what is left out of the dynamic file (02 §7)
  logIssues(config.issues, warn);
  const drift = await pluginsDrift(options.stateDir, config.main.plugins);
  const driftIssues = drift === undefined ? [] : [drift];
  logIssues(driftIssues, warn);

  const runtime = await prepareRuntimeDir(options.runtime);
  if (!runtime.ok) {
    const { path, kind: reason } = runtime;
    log.fatal('the runtime directory is refused', undefined, { path, reason });
    return { ok: false, kind: 'runtime-dir', path, reason };
  }

  const running: RunningDaemon = {
    dynamicConfig: config.main.dynamicConfig,
    config,
    read,
    runners: new Map(),
  };
  const { builtInRoot, systemRoot, stateDir, kapsleVersion } = options;
  const state = new ControlState({
    mode: config.main.dynamicConfig ? 'dynamic' : 'static',
    stateDir,
    roots: { builtin: builtInRoot, ...(systemRoot === undefined ? {} : { system: systemRoot }) },
    kapsleVersion,
    registry,
    calendar: deps.calendar ?? systemCalendar,
    log,
    runners: running.runners,
    unmoved: () => failedMove?.unmoved ?? [],
    pluginIssues: [...assembly.issues, ...driftIssues],
  });
  await state.publish(config, config.issues);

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
  // a `main` driver may call before the passes below have ended
  let markBooted = (): void => undefined;
  const booted = new Promise<void>((resolve) => {
    markBooted = resolve;
  });
  const queue = serialized(booted);
  // the applies and reloads asked for and not ended: while there is one, an apply is `busy`
  let pending = 0;
  const claim = (): (() => void) => {
    pending += 1;
    let held = true;
    return () => {
      if (held) pending -= 1;
      held = false;
    };
  };
  /** One reload, to be run in the queue. `ended` runs before its end is shown. */
  const reloadNow = (ended: () => void): Promise<DaemonReload> => {
    // not so when the static file does not parse
    let filesRead = false;
    return reloadDaemon(running, {
      registry,
      log,
      checkFiles: (dynamicConfig) =>
        checkFiles(options, registry, log, {
          dynamicConfig,
          move: failedMove !== undefined,
          onMoved: async (moved, before) => {
            noteMove(moved, before);
            const dynamic = await moved.follow(running.config.dynamic);
            running.config = { ...running.config, dynamic };
          },
          keepRevisions: running.config.main.keepRevisions,
          onRead: (files) => {
            const { dynamic } = files.unparsable === undefined ? files : running.read;
            running.read = { ...files, dynamic };
            filesRead = true;
          },
        }),
      report: (issues, accepted) => {
        logIssues(issues, accepted ? warn : errorLine(log));
      },
      shown: {
        rejected: async (issues) => {
          ended();
          if (filesRead) await state.showRead(running.config, running.read, issues);
          else state.rejected(issues, running.read.revision);
        },
        publish: (files, issues, progress) => state.publish(files, issues, progress),
        progress: (progress) => {
          if (progress.phase === 'done') ended();
          state.progress(progress);
        },
      },
      // without the key the settings are again those of before the config was read (07 §3.3.1)
      applyLogging: ({ logging }) =>
        applyLogging(sinks, logging ?? { level: 'info', pretty: false }),
      spawn,
      bringUp: (instances) => bringUp(instances, log),
    });
  };
  const reload = (): Promise<DaemonReload> => {
    const release = claim();
    return queue.run(() => reloadNow(release)).finally(release);
  };

  const applyDeps: ApplyDeps = { stateDir, registry, log };
  const validate: MainControl['validate'] = async (candidate) => {
    const checked = await checkCandidate(running, state.snapshot().config, candidate, applyDeps);
    return { issues: [...checked.issues], plan: checked.ok ? checked.plan : {} };
  };
  const refused = (rule: 'busy' | 'conflict', message: string): ApplyResult => ({
    outcome: 'invalid',
    issues: [ruleIssue([], rule, message)],
  });
  /** Resolves with the answer; the reload it starts runs after that (03 §3.1). */
  const apply: MainControl['apply'] = (candidate, baseRevision) => {
    if (!running.dynamicConfig) return Promise.reject(new Error('static-config'));
    if (pending > 0) {
      return Promise.resolve(refused('busy', 'Another apply or a reload is running'));
    }
    const release = claim();
    return new Promise<ApplyResult>((resolve, reject) => {
      let answered = false;
      // released first: the caller's next apply is not `busy`
      const end = (result: ApplyResult): void => {
        release();
        resolve(result);
      };
      queue
        .run(async () => {
          // a hand edit no reload has read is taken in, and shown before the answer (03 §5.1)
          const edit = await readHandEdit({
            ...applyDeps,
            keepRevisions: running.config.main.keepRevisions,
            last: running.read,
          });
          if (edit.found) {
            running.read = edit.read;
            await state.showRead(running.config, running.read);
          }
          if (edit.found || baseRevision !== running.read.revision) {
            end(refused('conflict', 'The config has changed since it was read'));
            return;
          }
          const reading = state.snapshot().config;
          const checked = await checkCandidate(running, reading, candidate, applyDeps);
          if (!checked.ok) {
            end({ outcome: 'invalid', issues: checked.issues });
            return;
          }
          const revision = await writeCandidate(running, checked, applyDeps);
          answered = true;
          resolve({ outcome: 'applied', revision, plan: checked.plan });
          // what waits for the answer goes first: the reload may stop the api that relays it
          await new Promise((next) => setImmediate(next));
          await reloadNow(release);
        })
        .catch((error: unknown) => {
          if (answered) log.error('the reload of an apply failed', error);
          else reject(error instanceof Error ? error : new Error(String(error)));
        })
        .finally(release);
    });
  };
  const stop = (): Promise<void> => queue.stop(shutDown);
  const exit =
    deps.exit ??
    ((): void => {
      process.exit(0);
    });
  let exiting: Promise<void> | undefined;

  const factory = (deps.createRunnerFactory ?? createRunnerFactory)({
    runtimeDir: runtime.path,
    stateDir,
    configDir: options.configDir,
    clock: new SystemClock(),
    sinks,
    mainControl: createMainControl(state, {
      validate,
      apply,
      restart: (key) => queue.run(() => restart(key)),
      reload,
      shutDown: () => (exiting ??= stop().finally(exit)),
      failed: (what, error) => {
        log.error(`${what} failed`, error);
      },
    }),
  });
  const spawn: ReloadSteps['spawn'] = (kind, id, instance, daemonLogFile, privates) => {
    const { module, type, run, links, config: decoded } = instance;
    const runner = factory.spawn(module, kind, id, type, run, links, assembly.manifest);
    state.track(runner, instance);
    if (daemonLogFile !== undefined) runner.setDaemonLogFile(daemonLogFile);
    if (privates.length > 0) runner.setPrivateLinks(privates);
    return { runner, config: decoded };
  };
  /** Spawns an instance of the running config and holds its runner. */
  const launch = (
    key: InstanceKey,
    kind: 'driver' | 'api',
    id: string,
    instance: LinkedInstance,
  ): Spawned => {
    const { main, drivers } = running.config;
    const privates = kind === 'api' ? privateLinks(instance, drivers) : [];
    const spawned = spawn(kind, id, instance, main.logging?.file, privates);
    running.runners.set(key, spawned.runner);
    return spawned;
  };
  /** The explicit restart of 02 §7.1: a stopped runner is done for, so a new one is spawned. */
  const restart = async (key: InstanceKey): Promise<void> => {
    const target = targetsOf(running.config).get(key);
    // `drivers.main` cannot be restarted (03 §2.4)
    if (target === undefined || key === 'drivers.main') {
      throw new Error(`unknown-instance: ${key}`);
    }
    const old = running.runners.get(key);
    if (old !== undefined) await stopAll([old], log);
    running.runners.delete(key);
    await bringUp([launch(key, target.kind, target.id, target.instance)], log);
  };

  const spawned = [...targetsOf(config)].map(([key, { kind, id, instance }]) =>
    launch(key, kind, id, instance),
  );
  // the `main` driver got its first snapshot at its own spawn, before the later ones
  state.changed();
  await bringUp(spawned, log);
  markBooted();

  return { ok: true, daemon: { reload, stop } };
}

/**
 * The calls that change the instances never interleave: each waits for those before it, the first
 * for `ready`. After `stop` none is taken.
 */
function serialized(ready: Promise<void>) {
  let last: Promise<unknown> = ready;
  let stopped: Promise<void> | undefined;
  const settled = (): void => undefined;
  return {
    run: <T>(task: () => Promise<T>): Promise<T> => {
      if (stopped !== undefined) return Promise.reject(new Error('the daemon is stopping'));
      const result = last.then(task);
      last = result.then(settled, settled);
      return result;
    },
    stop: (task: () => Promise<void>): Promise<void> => (stopped ??= last.then(task)),
  };
}

/**
 * Steps 2–5 of 02 §7. Logs the issues of a failed check; those of an accepted one are the caller's.
 * With `move`, newly `sensitive` values are moved out of the files first (03 §4), then a hand edit of
 * the dynamic file is stored, whatever the checks then say (03 §5.1).
 *
 * `keepRevisions` counts while the static file gives none; without it no revision is dropped then.
 *
 * `dynamicConfig` replaces the static file's key. `onRead` runs once both files are read, whatever
 * the checks then say; `onChecked` runs after step 4.
 */
async function checkFiles(
  { stateDir, configDir, staticDefault }: DaemonOptions,
  registry: PluginRegistry,
  log: Logger,
  {
    dynamicConfig,
    move,
    onMoved,
    onRead,
    onChecked,
    keepRevisions: kept = Number.MAX_SAFE_INTEGER,
  }: {
    readonly dynamicConfig?: boolean;
    readonly keepRevisions?: number;
    readonly move: boolean;
    /** `before` is the dynamic file's content the move started from. */
    readonly onMoved: (moved: MoveSensitive, before: Value | undefined) => void | Promise<void>;
    readonly onRead: (files: LastRead) => void;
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
  const read = await readConfigFiles(files, dynamicConfig, staticDefault);
  if (!read.ok) return failed(read.issues);
  let { contents } = read;
  const noteRead = (): void => {
    const { staticContent, dynamic } = contents;
    const content = dynamic.state === 'read' ? dynamic.content : undefined;
    const revision = content === undefined ? 0 : checkSkeleton(content, 'dynamic').revision;
    const unparsable = dynamic.state === 'unparsable' ? { unparsable: dynamic.issue } : {};
    onRead({ staticContent, dynamic: content, revision, ...unparsable });
  };
  noteRead();
  let merged = mergeConfig(contents);
  const keepRevisions = merged.ok ? merged.main.keepRevisions : kept;
  const asRead = contents;
  let compare: AdoptDynamicFileInput['compare'];
  // whether the file still holds values to move: then nothing else is written to it
  let held = false;
  if (move && contents.dynamic.state !== 'off') {
    const before = contents.dynamic.state === 'read' ? contents.dynamic.content : undefined;
    const moved = await moveSensitive({ stateDir, content: before, registry });
    await onMoved(moved, before);
    if (!moved.ok) {
      const { kind, unmoved, error } = moved;
      log.error('newly sensitive values are not moved', error, { kind, unmoved });
      compare = moved.compare;
      held = compare === undefined;
    }
    contents = withDynamic(contents, moved.content);
  }
  if (!held) {
    const input = { stateDir, keepRevisions, registry };
    contents = await adopt(contents, compare === undefined ? input : { ...input, compare }, log);
  }
  if (contents !== asRead) {
    noteRead();
    merged = mergeConfig(contents);
  }
  if (!merged.ok) return failed(merged.issues);
  const secrets = contents.dynamic.state === 'off' ? {} : await storedSecrets(stateDir, log);
  const checked = await checkContents({
    contents,
    merged,
    registry,
    log,
    secrets,
    ...(onChecked === undefined ? {} : { onChecked }),
  });
  return checked.ok ? checked : failed(checked.issues);
}

/** `contents` with `content` in the dynamic file; itself when that is what it holds. */
function withDynamic(contents: ConfigContents, content: Value | undefined): ConfigContents {
  const { dynamic } = contents;
  if (dynamic.state !== 'read' || content === undefined || content === dynamic.content) {
    return contents;
  }
  return { ...contents, dynamic: { state: 'read', content } };
}

/** `contents` with what the dynamic file holds after `adoptDynamicFile`; itself when unchanged. */
async function adopt(
  contents: ConfigContents,
  input: Omit<AdoptDynamicFileInput, 'content'>,
  log: Logger,
): Promise<ConfigContents> {
  const { dynamic } = contents;
  if (dynamic.state !== 'read') return contents;
  const adopted = await adoptDynamicFile({ ...input, content: dynamic.content });
  if (!adopted.ok) {
    log.error('the hand edit is not stored: the secrets file cannot be read', undefined, {
      path: secretsPath(input.stateDir),
    });
    return contents;
  }
  return withDynamic(contents, adopted.content);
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
