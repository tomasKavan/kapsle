// What `main` shows the `main` driver, kept up to date (03 §2.2, §2.3).
import { isDeepStrictEqual } from 'node:util';
import type {
  CalendarClock,
  ConfigReading,
  ControlSnapshot,
  InstanceInfo,
  InstanceKey,
  Issue,
  Logger,
  PluginRegistry,
  PluginSettings,
  ReloadProgress,
  Value,
} from '@kapsle/module-sdk';

import { writtenAlike, type CheckedFiles, type LastRead } from './daemon-reload.js';
import { entryViews } from './entry-views.js';
import type { LinkedInstance } from './link-instances.js';
import type { MainConfig } from './main-config.js';
import { readNewestRevision } from './read-newest-revision.js';
import type { Runner } from './runner.js';

export interface ControlStateOptions {
  /** `main.dynamicConfig` of startup. */
  readonly mode: ConfigReading['mode'];
  readonly stateDir: string;
  readonly roots: PluginSettings['roots'];
  /** The release the plugins were assembled with. */
  readonly kapsleVersion: string;
  readonly registry: PluginRegistry;
  readonly calendar: CalendarClock;
  readonly log: Logger;
  /** The runners of the daemon, as they are at each call. */
  readonly runners: ReadonlyMap<InstanceKey, Runner<unknown>>;
  /** The `unmoved` of the snapshot, as it is at each call (03 §2.2). */
  readonly unmoved: () => readonly number[];
  /** Of the plugin packages (04 §9.2, §9.5): they hold until a restart, whatever a reload finds. */
  readonly pluginIssues: readonly Issue[];
}

/** What is remembered of a runner: its instance may already be out of the config. */
interface Tracked {
  instance: LinkedInstance;
  since: Date;
}

export class ControlState {
  readonly #options: ControlStateOptions;
  readonly #listeners: ((s: ControlSnapshot) => void)[] = [];
  readonly #tracked = new WeakMap<Runner<unknown>, Tracked>();
  /** `reading.issues` also holds those of a rejected reload; `issues` only those of `files`. */
  #current:
    | {
        readonly files: CheckedFiles;
        readonly issues: readonly Issue[];
        readonly reading: ConfigReading;
        /** The plugins nested in the entries of `reading`. */
        readonly nested: ControlSnapshot['nested'];
        /** The dynamic file's content `reading` shows. */
        readonly shown: Value | undefined;
      }
    | undefined;

  constructor(options: ControlStateOptions) {
    this.#options = options;
  }

  /**
   * Makes `files` the config shown. `issues` are those of the reading; `reload` is the progress of
   * the reload that made it current.
   */
  async publish(
    files: CheckedFiles,
    issues: readonly Issue[],
    reload?: ReloadProgress,
  ): Promise<void> {
    const { nested, ...entries } = await this.#entries(files, files);
    const reading: ConfigReading = {
      mode: this.#options.mode,
      revision: files.revision,
      ...entries,
      issues,
      ...(reload === undefined ? {} : { reload }),
    };
    this.#current = { files, issues, reading, nested, shown: files.dynamic };
    this.changed();
  }

  /**
   * A reload failed before the files were read: the reading stays, with why it failed. Why an
   * earlier one could not read the static file goes (03 §2.3). `revision` is that of the dynamic
   * file as last read.
   */
  rejected(issues: readonly Issue[], revision: number): void {
    this.#update((reading) => ({
      ...reading,
      revision,
      issues: joined(
        reading.issues.filter(({ path }) => !isDeepStrictEqual(path, ['static'])),
        issues,
      ),
      reload: { revision, phase: 'rejected', results: {} },
    }));
  }

  /**
   * Shows the files as `read`, each entry `active` or `left-out` against `running`; the instances
   * stay (03 §2.3). With `rejected`, the issues of a rejected reload, `reload` shows that too.
   */
  async showRead(
    running: CheckedFiles,
    read: LastRead,
    rejected?: readonly Issue[],
  ): Promise<void> {
    const { nested, ...entries } = await this.#entries(running, read);
    const current = this.#current;
    if (current === undefined) return;
    const { revision, dynamic, unparsable } = read;
    // an entry written as it runs keeps its issue of the last start or successful reload
    const old = current.issues.filter(
      (issue) => writtenAlike(issue, running.dynamic, dynamic) ?? issue.rule === 'restart-needed',
    );
    // a hand edit is not checked: what the last check said of what it did not touch stays
    const found =
      rejected ??
      current.reading.issues.filter(
        (issue) =>
          writtenAlike(issue, current.shown, dynamic) ??
          (issue.path[0] === 'static' || issue.path[0] === 'main'),
      );
    const reading: ConfigReading = {
      ...current.reading,
      revision,
      ...entries,
      issues: joined(joined(old, found), unparsable === undefined ? [] : [unparsable]),
      ...(rejected === undefined ? {} : { reload: { revision, phase: 'rejected', results: {} } }),
    };
    this.#current = { ...current, reading, nested, shown: dynamic };
    this.changed();
  }

  /** The entries of the files, each `active` or `left-out` against `running`, and their plugins. */
  async #entries(
    running: CheckedFiles,
    { staticContent, dynamic }: Pick<LastRead, 'staticContent' | 'dynamic'>,
  ): Promise<Pick<ConfigReading, 'drivers' | 'apis'> & Pick<ControlSnapshot, 'nested'>> {
    const { mode, stateDir, registry } = this.#options;
    const revision = mode === 'dynamic' ? await readNewestRevision(stateDir) : undefined;
    const input = { staticContent, dynamic, revision, registry };
    const drivers = await entryViews({ ...input, section: 'drivers', accepted: running.drivers });
    const apis = await entryViews({ ...input, section: 'apis', accepted: running.apis });
    return {
      drivers: drivers.views,
      apis: apis.views,
      nested: { ...drivers.nested, ...apis.nested },
    };
  }

  progress(reload: ReloadProgress): void {
    this.#update((reading) => ({ ...reading, reload }));
  }

  /** To be called for each runner that is spawned, before its first call. */
  track(runner: Runner<unknown>, instance: LinkedInstance): void {
    const tracked: Tracked = { instance, since: this.#options.calendar.now() };
    this.#tracked.set(runner, tracked);
    runner.onStateChange(() => {
      tracked.since = this.#options.calendar.now();
      this.changed();
    });
  }

  changed(): void {
    if (this.#listeners.length === 0) return;
    const snapshot = this.snapshot();
    for (const listener of this.#listeners) {
      try {
        listener(snapshot);
      } catch (error) {
        this.#options.log.error('onChange of mainControl failed', error);
      }
    }
  }

  onChange(cb: (s: ControlSnapshot) => void): void {
    this.#listeners.push(cb);
  }

  snapshot(): ControlSnapshot {
    const current = this.#current;
    if (current === undefined) throw new Error('no config is published');
    const { main } = current.files;
    const unmoved = this.#options.unmoved();
    const issues = [...this.#options.pluginIssues, ...current.reading.issues];
    return {
      config: { ...current.reading, issues },
      instances: this.#instances(current.files),
      plugins: this.#plugins(main),
      nested: current.nested,
      ...(unmoved.length === 0 ? {} : { unmoved }),
    };
  }

  #update(change: (reading: ConfigReading) => ConfigReading): void {
    if (this.#current === undefined) return;
    this.#current = { ...this.#current, reading: change(this.#current.reading) };
    this.changed();
  }

  #plugins({ plugins }: MainConfig): PluginSettings {
    const { registry, locked, packages } = plugins;
    return {
      registry,
      locked,
      ...(packages === undefined ? {} : { packages }),
      roots: this.#options.roots,
      kapsleVersion: this.#options.kapsleVersion,
    };
  }

  #instances({ drivers, apis }: CheckedFiles): InstanceInfo[] {
    return [...this.#options.runners].flatMap(([key, runner]) => {
      const tracked = this.#tracked.get(runner);
      if (tracked === undefined) return [];
      const { kind, id, placement, state, pid, threadId, lastError } = runner;
      const { type, source, links } = (kind === 'driver' ? drivers : apis)[id] ?? tracked.instance;
      return [
        {
          key,
          id,
          kind,
          type,
          source,
          placement,
          state,
          since: tracked.since,
          links,
          ...(pid === undefined ? {} : { pid }),
          ...(threadId === undefined ? {} : { threadId }),
          ...(lastError === undefined ? {} : { lastError }),
        },
      ];
    });
  }
}

/** `issues` with those of `more` it does not hold yet. */
function joined(issues: readonly Issue[], more: readonly Issue[]): Issue[] {
  const added = more.filter((issue) => !issues.some((one) => isDeepStrictEqual(one, issue)));
  return [...issues, ...added];
}
