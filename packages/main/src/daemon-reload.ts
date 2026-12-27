import { isDeepStrictEqual } from 'node:util';
import type {
  DriverId,
  InstanceKind,
  Issue,
  Logger,
  PluginRegistry,
  ReloadProgress,
  Value,
} from '@kapsle/module-sdk';

import { privateLinks, type LinkedInstance } from './link-instances.js';
import type { MainConfig } from './main-config.js';
import { mapEntries } from './map-entries.js';
import { isMapping } from './mapping.js';
import {
  computeReloadPlan,
  type InstanceKey,
  type ReloadConfig,
  type ReloadPlan,
} from './reload-plan.js';
import { ruleIssue } from './rule-issue.js';
import type { Runner } from './runner.js';

/** How a reload ended (02 §7.1). */
export interface DaemonReload {
  /**
   * `false`: a check of steps 2–5 failed, and every instance and `main:` key is as before. `true`
   * also when an instance failed while the new config was applied.
   */
  readonly ok: boolean;
  /**
   * With `ok: false`, why. With `ok: true`, what is left out of the dynamic file (02 §7), and `rule`
   * `restart-needed` at `['main', 'dynamicConfig']` while that key differs from the one the daemon
   * started with.
   */
  readonly issues: readonly Issue[];
}

/** A config that passed steps 2–5 of 02 §7, with what the next reload compares against. */
export interface CheckedFiles extends ReloadConfig {
  /** What is left out of the dynamic file, and why. */
  readonly issues: readonly Issue[];
  /** The dynamic file's; 0 without one. */
  readonly revision: number;
  /** The static file as written. */
  readonly staticContent: Value;
  /** The dynamic file as written; `undefined` when it was not read or does not parse. */
  readonly dynamic: Value | undefined;
}

/** The files as last read, also by a reload that was then rejected (03 §3.1). */
export interface LastRead {
  /** The static file as written. */
  readonly staticContent: Value;
  /**
   * The dynamic file as written, as it last parsed: kept while it does not (03 §2.3). `undefined`
   * when it was not read, or has not parsed since the start.
   */
  readonly dynamic: Value | undefined;
  /** The dynamic file's; 0 without one, and while it does not parse. */
  readonly revision: number;
  /** Why the dynamic file does not parse. */
  readonly unparsable?: Issue;
}

/** A spawned runner and the config it is to be configured with. */
export interface Spawned {
  readonly runner: Runner<unknown>;
  readonly config: unknown;
}

/** What a reload changes of a started daemon. */
export interface RunningDaemon {
  /** `main.dynamicConfig` of startup: a change takes effect at a restart only. */
  readonly dynamicConfig: boolean;
  config: CheckedFiles;
  /** Ahead of `config` after a rejected reload: what an apply starts from. */
  read: LastRead;
  /** One per instance of `config`, but for one whose spawn failed. */
  readonly runners: Map<InstanceKey, Runner<unknown>>;
}

/** What a reload shares with startup. */
export interface ReloadSteps {
  readonly registry: PluginRegistry;
  readonly log: Logger;
  /** Steps 2–5 of 02 §7; logs the issues when it fails. */
  checkFiles(
    dynamicConfig: boolean,
  ): Promise<
    | ({ readonly ok: true } & CheckedFiles)
    | { readonly ok: false; readonly issues: readonly Issue[] }
  >;
  report(issues: readonly Issue[], accepted: boolean): void;
  /** What `MainControl` shows of the reload (03 §3.2). `publish` makes `files` the config shown. */
  readonly shown: {
    rejected(issues: readonly Issue[]): Promise<void>;
    publish(files: CheckedFiles, issues: readonly Issue[], reload: ReloadProgress): Promise<void>;
    progress(reload: ReloadProgress): void;
  };
  applyLogging(main: MainConfig): Promise<void>;
  /**
   * `daemonLogFile` is `main.logging.file` of the config the instance is spawned for, `privates`
   * its private links there, none for a driver.
   */
  spawn(
    kind: InstanceKind,
    id: string,
    instance: LinkedInstance,
    daemonLogFile: string | undefined,
    privates: readonly DriverId[],
  ): Spawned;
  /** Configures, then starts; a failure is logged. */
  bringUp(instances: readonly Spawned[]): Promise<void>;
}

/** One reload (02 §7.1). The caller runs one at a time. */
export async function reloadDaemon(
  daemon: RunningDaemon,
  steps: ReloadSteps,
): Promise<DaemonReload> {
  const checked = await steps.checkFiles(daemon.dynamicConfig);
  if (!checked.ok) {
    await steps.shown.rejected(checked.issues);
    return { ok: false, issues: checked.issues };
  }
  const next = daemon.dynamicConfig ? checked : withoutBootstrap(checked);
  const before = daemon.config;
  if (next.issues.some((issue) => !isTolerated(issue, before, next))) {
    steps.report(next.issues, false);
    await steps.shown.rejected(next.issues);
    return { ok: false, issues: next.issues };
  }

  const issues = [...next.issues];
  if (next.main.dynamicConfig !== daemon.dynamicConfig) {
    const message = '`dynamicConfig` takes effect at the next restart of the daemon';
    issues.push(ruleIssue(['main', 'dynamicConfig'], 'restart-needed', message));
  }
  // before anything changes: an `isConfigEqual` that throws leaves all as it was
  const plan = planOf(daemon, next, steps.registry);
  await steps.applyLogging(next.main);
  steps.report(issues, true);
  // current from here on, whatever happens to an instance
  daemon.config = next;
  const logFile = next.main.logging?.file;
  if (logFile !== before.main.logging?.file) {
    for (const runner of daemon.runners.values()) runner.setDaemonLogFile(logFile);
  }
  sendPrivateLinks(daemon, plan, before, next);
  const progress = (
    phase: ReloadProgress['phase'],
    results: ReloadProgress['results'] = {},
  ): ReloadProgress => ({ revision: next.revision, phase, results });
  await steps.shown.publish(next, issues, progress('prepare'));
  const results = await apply(daemon, plan, next, steps, () => {
    steps.shown.progress(progress('commit'));
  });
  steps.shown.progress(progress('done', results));
  return { ok: true, issues };
}

/**
 * `bootstrap` needs `dynamicConfig` (03 §2.4), which a static daemon gets at its next restart only
 * (02 §7.1): until then a reload adds no `bootstrap`.
 */
function withoutBootstrap(files: CheckedFiles): CheckedFiles {
  const apis = Object.fromEntries(Object.entries(files.apis).filter(([id]) => id !== 'bootstrap'));
  // `off` is as not set
  const { bootstrap } = files.main;
  const main =
    bootstrap === undefined
      ? files.main
      : { ...files.main, bootstrap: { ...bootstrap, enabled: 'off' as const } };
  return { ...files, main, apis };
}

/**
 * Whether a reload is accepted despite `issue`: its entry was left out already and is written as
 * before (02 §7.1). An issue of no entry, as a file that does not parse, always rejects.
 */
export function isTolerated(issue: Issue, before: CheckedFiles, next: CheckedFiles): boolean {
  const [section, id] = issue.path;
  return (
    before.issues.some(({ path }) => path[0] === section && path[1] === id) &&
    writtenAlike(issue, before.dynamic, next.dynamic) === true
  );
}

/** Whether the entry of `issue` is written alike in both; `undefined` for an issue of no entry. */
export function writtenAlike(
  { path: [section, id] }: Issue,
  one: Value | undefined,
  other: Value | undefined,
): boolean | undefined {
  if ((section !== 'drivers' && section !== 'apis') || typeof id !== 'string') return undefined;
  return isDeepStrictEqual(written(one, section, id), written(other, section, id));
}

/**
 * The running dynamic file after a move of newly `sensitive` values (03 §4) from `before` to
 * `after`. The move is no edit: an entry written in `before` as it runs takes its form in `after`, so
 * `isTolerated` does not see it as changed (02 §7.1).
 */
export async function followMove(
  running: Value | undefined,
  before: Value | undefined,
  after: Value | undefined,
): Promise<Value | undefined> {
  if (!isMapping(running)) return running;
  return mapEntries(running, (key, entry) => {
    const [section = '', id = ''] = key.split('.');
    const moved = written(after, section, id);
    const unedited = isDeepStrictEqual(entry, written(before, section, id));
    return Promise.resolve(unedited && isMapping(moved) ? moved : entry);
  });
}

function written(content: Value | undefined, section: string, id: string): Value | undefined {
  const entries = isMapping(content) ? content[section] : undefined;
  return isMapping(entries) && Object.hasOwn(entries, id) ? entries[id] : undefined;
}

interface Target {
  readonly kind: InstanceKind;
  readonly id: string;
  readonly instance: LinkedInstance;
}

/** The instances of a config, the built-in ones too. */
export function targetsOf({ drivers, apis }: ReloadConfig): ReadonlyMap<InstanceKey, Target> {
  return new Map<InstanceKey, Target>([
    ...Object.entries(drivers).map(([id, instance]): [InstanceKey, Target] => [
      `drivers.${id}`,
      { kind: 'driver', id, instance },
    ]),
    ...Object.entries(apis).map(([id, instance]): [InstanceKey, Target] => [
      `apis.${id}`,
      { kind: 'api', id, instance },
    ]),
  ]);
}

/** An instance with no runner counts as failed: it is spawned again. */
export function planOf(
  { config, runners }: RunningDaemon,
  next: CheckedFiles,
  registry: PluginRegistry,
): ReloadPlan {
  const failed = new Set(
    [...targetsOf(config).keys()].filter((key) => {
      const runner = runners.get(key);
      return runner === undefined || runner.state === 'failed';
    }),
  );
  return computeReloadPlan(config, next, registry, failed);
}

/**
 * The new list to each api that keeps its runner and whose private links change, whatever its
 * bucket (02 §7.1). A replaced one gets it at its spawn.
 */
function sendPrivateLinks(
  { runners }: RunningDaemon,
  plan: ReloadPlan,
  before: ReloadConfig,
  next: ReloadConfig,
): void {
  for (const [id, instance] of Object.entries(next.apis)) {
    const key: InstanceKey = `apis.${id}`;
    const runner = runners.get(key);
    const previous = before.apis[id];
    if (runner === undefined || previous === undefined || plan.replaced.includes(key)) continue;
    const had = privateLinks(previous, before.drivers);
    const has = privateLinks(instance, next.drivers);
    // neither holds a driver twice
    if (had.length === has.length && has.every((to) => had.includes(to))) continue;
    runner.setPrivateLinks(has);
  }
}

/**
 * Prepare for every instance, then commit (02 §7.1, 05 §10). Failures are logged. Returns how each
 * instance of the plan ended (03 §3.2); `committing` runs between the two.
 */
async function apply(
  { runners }: RunningDaemon,
  plan: ReloadPlan,
  next: CheckedFiles,
  steps: ReloadSteps,
  committing: () => void,
): Promise<ReloadProgress['results']> {
  const targets = targetsOf(next);
  const failed = new Set<InstanceKey>();

  const logFailure = (what: string, error: unknown, kind: InstanceKind, id: string): void => {
    steps.log.error(`${what} failed`, error, { instanceId: id, kind });
  };
  /** Calls the runner of each of `keys`; returns those whose call failed. */
  const call = async (
    keys: readonly InstanceKey[],
    what: string,
    run: (runner: Runner<unknown>, key: InstanceKey) => Promise<void>,
  ): Promise<ReadonlySet<InstanceKey>> => {
    const rejected = new Set<InstanceKey>();
    await Promise.all(
      keys.map(async (key) => {
        const runner = runners.get(key);
        if (runner === undefined) return;
        try {
          await run(runner, key);
        } catch (error) {
          rejected.add(key);
          failed.add(key);
          logFailure(what, error, runner.kind, runner.id);
        }
      }),
    );
    return rejected;
  };
  /** `call` for instances that stay, with the entry of the new config. */
  const reloadEach = (
    keys: readonly InstanceKey[],
    what: string,
    run: (runner: Runner<unknown>, instance: LinkedInstance) => Promise<void>,
  ): Promise<ReadonlySet<InstanceKey>> =>
    call(keys, what, async (runner, key) => {
      const target = targets.get(key);
      if (target !== undefined) await run(runner, target.instance);
    });

  // the barrier: nothing is committed before every prepare has settled
  const [, unprepared, unlinked] = await Promise.all([
    call([...plan.removed, ...plan.replaced], 'stop', async (runner, key) => {
      try {
        await runner.stop();
      } finally {
        runners.delete(key);
      }
    }),
    reloadEach(plan.changed, 'prepareReload', (runner, { config, links }) =>
      runner.prepareReload(config, links),
    ),
    reloadEach(plan.linksOnly, 'relink', (runner, { links }) => runner.relink(links, 'prepare')),
  ]);

  const spawned = [...plan.added, ...plan.replaced].flatMap((key) => {
    const target = targets.get(key);
    if (target === undefined) return [];
    const { kind, id, instance } = target;
    try {
      const privates = kind === 'api' ? privateLinks(instance, next.drivers) : [];
      const one = steps.spawn(kind, id, instance, next.main.logging?.file, privates);
      runners.set(key, one.runner);
      return [one];
    } catch (error) {
      failed.add(key);
      logFailure('spawn', error, kind, id);
      return [];
    }
  });
  // after the spawns: the snapshot it pushes lists them
  committing();
  // a failed instance is never reloaded in place
  await Promise.all([
    steps.bringUp(spawned),
    reloadEach(
      plan.changed.filter((key) => !unprepared.has(key)),
      'commitReload',
      (runner, { config, links }) => runner.commitReload(config, links),
    ),
    reloadEach(
      plan.linksOnly.filter((key) => !unlinked.has(key)),
      'relink',
      (runner, { links }) => runner.relink(links, 'commit'),
    ),
  ]);

  const planned = [plan.removed, plan.replaced, plan.changed, plan.linksOnly, plan.added].flat();
  return Object.fromEntries(
    planned.map((key) => {
      const ok = !failed.has(key) && runners.get(key)?.state !== 'failed';
      return [key, ok ? 'ok' : 'failed'];
    }),
  );
}
