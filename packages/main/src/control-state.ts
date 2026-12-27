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
} from '@kapsle/module-sdk';

import type { CheckedFiles, LastRead } from './daemon-reload.js';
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
  readonly registry: PluginRegistry;
  readonly calendar: CalendarClock;
  readonly log: Logger;
  /** The runners of the daemon, as they are at each call. */
  readonly runners: ReadonlyMap<InstanceKey, Runner<unknown>>;
  /** The `unmoved` of the snapshot, as it is at each call (03 §2.2). */
  readonly unmoved: () => readonly number[];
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
    const { mode, stateDir, registry } = this.#options;
    const { staticContent, dynamic } = files;
    const revision = mode === 'dynamic' ? await readNewestRevision(stateDir) : undefined;
    const input = { staticContent, dynamic, revision, registry };
    const reading: ConfigReading = {
      mode,
      revision: files.revision,
      drivers: await entryViews({ ...input, section: 'drivers', accepted: files.drivers }),
      apis: await entryViews({ ...input, section: 'apis', accepted: files.apis }),
      issues,
      ...(reload === undefined ? {} : { reload }),
    };
    this.#current = { files, issues, reading };
    this.changed();
  }

  /**
   * A reload failed a check: the config shown and its issues stay, with why it failed. `revision`
   * is that of the dynamic file as read, so an apply from before a hand edit is `conflict`.
   */
  rejected(issues: readonly Issue[], revision: number): void {
    this.#update((reading, kept) => ({
      ...reading,
      revision,
      issues: [
        ...kept,
        ...issues.filter((issue) => !kept.some((one) => isDeepStrictEqual(one, issue))),
      ],
      reload: { revision, phase: 'rejected', results: {} },
    }));
  }

  /**
   * Shows the files as `read`, each entry `active` or `left-out` against `running`; the instances
   * stay (03 §2.3). With `rejected`, the issues of a rejected reload, `reload` shows that too.
   */
  showRead(running: CheckedFiles, read: LastRead, rejected?: readonly Issue[]): Promise<void> {
    const after = rejected === undefined ? 'a hand edit' : 'a rejected reload';
    const what = `${String(read.revision)} after ${after}, ${String(running.revision)} running`;
    return Promise.reject(new Error(`NotImplemented: showRead of ${what}`));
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
    return {
      config: current.reading,
      instances: this.#instances(current.files),
      plugins: this.#plugins(main),
      ...(unmoved.length === 0 ? {} : { unmoved }),
    };
  }

  #update(change: (reading: ConfigReading, issues: readonly Issue[]) => ConfigReading): void {
    if (this.#current === undefined) return;
    const { reading, issues } = this.#current;
    this.#current = { ...this.#current, reading: change(reading, issues) };
    this.changed();
  }

  #plugins({ plugins }: MainConfig): PluginSettings {
    const { registry, locked, packages } = plugins;
    return {
      registry,
      locked,
      ...(packages === undefined ? {} : { packages }),
      roots: this.#options.roots,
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
