/**
 * A real daemon over a `FakeRunnerFactory` with its files in a temp directory, for the cases of
 * `MainControl.validate` and `apply` (03 §3). `apis` and `drivers` come from the fixture modules.
 */
import { mkdir, mkdtemp, readdir, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Writable } from 'node:stream';
import type {
  ApplyResult,
  DynamicFile,
  Entry,
  Issue,
  MainControl,
  ReloadProgress,
  Value,
} from '@kapsle/module-sdk';

import { startDaemon, type Daemon } from '../daemon.js';
import { FakeRunnerFactory } from './fake-runner-factory.js';
import { installModules } from './module-fixtures.js';
import { stateFiles, type StateFiles } from './revision-fixtures.js';

export type Entries = Readonly<Record<string, Entry>>;

/** What a test changes of the reading to get the candidate, as a changeset does (03 §2.4). */
export interface Changes {
  readonly drivers?: { readonly set?: Entries; readonly remove?: readonly string[] };
  readonly apis?: { readonly set?: Entries; readonly remove?: readonly string[] };
}

/** An entry of `module-ok`; only a different `marker` makes its config differ. */
export const ok = (name: string, keys: Readonly<Record<string, Value>> = {}): Entry => ({
  type: 'module-ok',
  name,
  ...keys,
});

export const secretEntry = (keys: Readonly<Record<string, Value>> = {}): Entry => ({
  type: 'module-secret',
  ...keys,
});

export class ApplyHarness {
  readonly builtInRoot: string;
  readonly stateDir: string;
  readonly files: StateFiles;
  /** Everything the daemon logged to stdout. */
  stdout = '';
  runners: FakeRunnerFactory = new FakeRunnerFactory();
  readonly #root: string;
  readonly #configDir: string;
  readonly #daemons: Daemon[] = [];
  readonly #releases: (() => void)[] = [];
  #control: MainControl | undefined;

  private constructor(root: string) {
    this.#root = root;
    this.#configDir = join(root, 'config');
    this.builtInRoot = join(root, 'node_modules');
    this.stateDir = join(root, 'state');
    this.files = stateFiles(this.stateDir);
  }

  static async create(): Promise<ApplyHarness> {
    const harness = new ApplyHarness(await mkdtemp(join(tmpdir(), 'kapsle-apply-')));
    await mkdir(harness.stateDir);
    await mkdir(harness.#configDir);
    await installModules(harness.builtInRoot, [
      'module-host',
      'module-kv-store',
      'module-main',
      'module-ok',
      'module-secret',
      'module-load-fails',
    ]);
    // the fixture `kv-store` is never equal to itself; here `kv` changes only with its entry
    const kv = join(harness.builtInRoot, 'module-kv-store', 'dist', 'index.js');
    const source = await readFile(kv, 'utf8');
    await writeFile(kv, source.replace('() => false', '(prev, next) => prev.path === next.path'));
    return harness;
  }

  async dispose(): Promise<void> {
    for (const release of this.#releases) release();
    await Promise.all(this.#daemons.map((daemon) => daemon.stop()));
    await rm(this.#root, { recursive: true, force: true });
  }

  /** JSON is YAML. `main` adds keys to `main:`. */
  writeStatic(
    entries: { drivers?: Entries; apis?: Entries } = {},
    {
      dynamicConfig = true,
      main = {},
    }: { readonly dynamicConfig?: boolean; readonly main?: Readonly<Record<string, Value>> } = {},
  ): Promise<void> {
    const config = { main: { dynamicConfig, ...main }, ...entries };
    return this.writeStaticText(JSON.stringify(config));
  }

  writeStaticText(text: string): Promise<void> {
    return writeFile(join(this.#configDir, 'config.yaml'), text);
  }

  /** The dynamic file and the copy of its revision, so that it is no hand edit (03 §5.1). */
  async writeDynamic(
    content: { revision: number; drivers?: Value; apis?: Value },
    copy: Value = content,
  ): Promise<void> {
    await this.files.writeDynamic(content);
    await this.files.writeRevision(content.revision, copy);
  }

  async start(): Promise<Daemon> {
    this.runners = new FakeRunnerFactory();
    const result = await startDaemon(
      {
        builtInRoot: this.builtInRoot,
        stateDir: this.stateDir,
        configDir: this.#configDir,
        kapsleVersion: '1.4.0',
        runtime: { mode: 'user', override: join(this.#root, 'run') },
      },
      {
        stdout: new Writable({
          write: (chunk, _encoding, done) => {
            this.stdout += String(chunk);
            done();
          },
        }),
        createRunnerFactory: (options) => {
          this.#control = options.mainControl;
          return this.runners;
        },
      },
    );
    if (!result.ok) throw new Error(`not started: ${JSON.stringify(result)}`);
    this.#daemons.push(result.daemon);
    return result.daemon;
  }

  get control(): MainControl {
    if (this.#control === undefined) throw new Error('the daemon is not started');
    return this.#control;
  }

  get revision(): number {
    return this.control.snapshot().config.revision;
  }

  /** What the `main` driver sends: the dynamic entries of the reading, with `changes` (03 §3.1). */
  candidate(changes: Changes = {}): DynamicFile {
    const { config } = this.control.snapshot();
    const section = (name: 'drivers' | 'apis'): Record<string, Entry> => {
      const { set = {}, remove = [] } = changes[name] ?? {};
      const read = Object.entries(config[name])
        .filter(([, view]) => view.source === 'dynamic')
        .map(([id, view]): [string, Entry] => [id, view.entry]);
      const all = Object.entries({ ...Object.fromEntries(read), ...set });
      return Object.fromEntries(all.filter(([id]) => !remove.includes(id)));
    };
    return { revision: config.revision, drivers: section('drivers'), apis: section('apis') };
  }

  validate(changes: Changes = {}): ReturnType<MainControl['validate']> {
    return this.control.validate(this.candidate(changes));
  }

  apply(changes: Changes = {}, baseRevision: number = this.revision): Promise<ApplyResult> {
    return this.control.apply(this.candidate(changes), baseRevision);
  }

  /** Applies, checks that it was accepted and waits for the reload to end. */
  async applied(changes: Changes = {}): Promise<Extract<ApplyResult, { outcome: 'applied' }>> {
    const result = await this.apply(changes);
    if (result.outcome !== 'applied') throw new Error(`invalid: ${JSON.stringify(result.issues)}`);
    await this.reached('done', result.revision);
    return result;
  }

  /** Applies and returns the issues of the refusal. */
  async refused(changes: Changes = {}, baseRevision?: number): Promise<readonly Issue[]> {
    const result = await this.apply(changes, baseRevision);
    if (result.outcome !== 'invalid') throw new Error(`applied: ${JSON.stringify(result)}`);
    return result.issues;
  }

  /** Resolves once `config.reload` is at `phase`, of `revision` when given. */
  reached(phase: ReloadProgress['phase'], revision?: number): Promise<void> {
    const { control } = this;
    const there = (): boolean => {
      const { reload } = control.snapshot().config;
      return reload?.phase === phase && (revision === undefined || reload.revision === revision);
    };
    return new Promise((resolve) => {
      if (there()) resolve();
      else {
        control.onChange(() => {
          if (there()) resolve();
        });
      }
    });
  }

  /** Keeps the calls of `method` of a driver pending until released. */
  hold(id: string, method: 'prepareReload' | 'commitReload'): () => void {
    const release = this.runners.runner('driver', id).hold(method);
    this.#releases.push(release);
    return release;
  }

  /** `method kind id` of every runner call from `from` on. */
  callsFrom(from: number): string[] {
    return this.runners.calls.slice(from).map((c) => `${c.method} ${c.kind} ${c.id}`);
  }

  /** The configs the driver `id` got by `method`. */
  got(id: string, method = 'configure'): Value[] {
    return this.runners.calls
      .filter((call) => call.kind === 'driver' && call.id === id && call.method === method)
      .map(({ args }) => args[0] ?? null);
  }

  /** Every `config*` file below the state directory with its content. */
  async configFiles(): Promise<Record<string, string>> {
    const names = await readdir(this.stateDir, { recursive: true });
    const found: [string, string][] = [];
    for (const name of names.filter((one) => one.startsWith('config')).sort()) {
      const path = join(this.stateDir, name);
      if ((await stat(path)).isFile()) found.push([name, await readFile(path, 'utf8')]);
    }
    return Object.fromEntries(found);
  }
}
