/**
 * A state dir and the roots of 04 §9 in a temp directory, with a registry, for the tests of
 * building and staging a generation (04 §11).
 */
import {
  lstat,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { basename, dirname, join, relative, resolve } from 'node:path';
import { z } from 'zod';

import type { BuiltGeneration, BuiltInstall, Decide } from '../built-generation.js';
import { tryLock } from '../lock.js';
import type { NpmRunner, NpmRunOptions } from '../npm-runner.js';
import type { PackageSource } from '../package-source.js';
import { stageInstall, type StageInstallResult } from '../stage-install.js';
import { stageRemoval, type StageRemovalResult } from '../stage-removal.js';
import type { StageTarget } from '../stage-target.js';
import { FakeNpm } from './fake-npm.js';

/** The registry every install and removal of the fixture names. */
export const REGISTRY = 'https://registry.test';

type Ranges = Readonly<Record<string, string>>;

/** The dependency lists of a `package.json`. */
export interface Lists {
  readonly dependencies?: Ranges;
  readonly peerDependencies?: Ranges;
  readonly optionalDependencies?: Ranges;
  readonly devDependencies?: Ranges;
}

export interface PackageContent extends Lists {
  /** The `kapsle` key; none when left out. */
  readonly kapsle?: unknown;
  readonly publisher?: string;
  /** Besides the `package.json`. */
  readonly files?: Readonly<Record<string, string>>;
}

/** A package as `staged.json` pins it. */
export interface Pin {
  readonly name: string;
  readonly version: string;
  readonly integrity: string;
}

/** What a generation on disk holds; every list is sorted by name. */
export interface GenerationContents {
  /** The `dependencies` of its `package.json`. */
  readonly manifest: readonly string[];
  /** The root dependencies of its lock. */
  readonly locked: readonly Pin[];
  /** `name@version` of each package in `node_modules`. */
  readonly modules: readonly string[];
  /** Its `staged.json`. */
  readonly staged: readonly Pin[];
}

export type Pointer = 'current' | 'next' | 'previous';

/** What a call of the code under test may get besides its subject. */
export interface CallOptions<B extends BuiltGeneration> {
  readonly decide?: Decide<B>;
  /** Instead of `npm`. */
  readonly npm?: NpmRunner;
}

export interface StageFixture {
  readonly pluginsDir: string;
  /** Release 1.4.0; a built-in root that owns the kind `driver`, and an empty system root. */
  readonly target: StageTarget;
  /** What the code under test runs. */
  readonly npm: FakeNpm;
  /** Makes a version known to the registry; its integrity is `integrityOf(name, version)`. */
  publish(name: string, version: string, content?: PackageContent): void;
  /** `npm`, with `onRun` before each call. */
  watched(onRun: (dir: string, opts: NpmRunOptions) => void | Promise<void>): NpmRunner;
  /** Writes a package into the built-in or the system root. */
  addToRoot(source: 'builtin' | 'system', name: string, kapsle: unknown): Promise<void>;
  /** Writes `plugins.json` with exactly this text. */
  writePluginsJson(text: string): Promise<void>;

  /** Writes a whole generation with these packages (`name@version`), without touching any link. */
  generation(gen: string, specs: readonly string[]): Promise<void>;
  link(pointer: Pointer, gen: string): Promise<void>;
  /** The generation each link points at. */
  pointers(): Promise<Readonly<Record<Pointer, string | undefined>>>;
  /** The generation `next` points at; throws when nothing is staged. */
  staged(): Promise<string>;
  contents(gen: string): Promise<GenerationContents>;
  /** The names in `plugins/`, sorted; the lock and the cache left out. */
  entries(): Promise<readonly string[]>;
  /** What is in `.cache`. */
  cache(): Promise<readonly string[]>;
  /** Each path in `plugins/`, or in one entry of it, with its content or link and its write time. */
  snapshot(entry?: string): Promise<readonly string[]>;
  /** Holds the lock as another staging would, until the returned release or the end of the test. */
  holdLock(): Promise<() => void>;
  /** Whether nobody holds the lock. */
  isLockFree(): boolean;

  install(
    source: string | PackageSource,
    options?: CallOptions<BuiltInstall>,
  ): Promise<StageInstallResult>;
  uninstall(name: string, options?: CallOptions<BuiltGeneration>): Promise<StageRemovalResult>;
  /** Deletes everything. */
  dispose(): Promise<void>;
}

export const integrityOf = (name: string, version: string): string => `sha512-${name}-${version}`;

/** The pin of a published version. */
export const pin = (name: string, version: string): Pin => ({
  name,
  version,
  integrity: integrityOf(name, version),
});

/** The `kapsle` key of a healthy plugin package with one driver, `<namespace>.one`. */
export const pluginBlock = (
  namespace: string,
  more: Readonly<Record<string, unknown>> = {},
): object => ({
  manifest: 2,
  namespaces: [namespace],
  contributes: [{ kind: 'driver', id: `${namespace}.one`, path: './dist/index.js' }],
  ...more,
});

const pins = z.array(z.object({ name: z.string(), version: z.string(), integrity: z.string() }));
const stagedJson = z.object({ packages: pins });
const identity = z.object({ name: z.string(), version: z.string() });
const manifestJson = z.object({ dependencies: z.record(z.string(), z.string()).optional() });
const lockJson = z.object({
  packages: z.record(
    z.string(),
    z.object({
      version: z.string().optional(),
      integrity: z.string().optional(),
      dependencies: z.record(z.string(), z.string()).optional(),
    }),
  ),
});

/** The lock, and the journal SQLite keeps next to it while it is held. */
const NOT_LISTED = ['.lock', '.lock-journal', '.cache'];

const readJson = async (path: string): Promise<unknown> => JSON.parse(await readFile(path, 'utf8'));

const byName = (a: Pin, b: Pin): number => (a.name < b.name ? -1 : 1);

async function writeText(path: string, text: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, text);
}

/** Empty for a directory that is not there. */
async function namesIn(dir: string): Promise<readonly string[]> {
  try {
    return (await readdir(dir)).sort();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw error;
  }
}

async function snapshotOf(path: string, base: string): Promise<readonly string[]> {
  const stats = await lstat(path);
  const line = (what: string): string => `${relative(base, path)} ${what} ${String(stats.mtimeMs)}`;
  if (stats.isSymbolicLink()) return [line(`-> ${await readlink(path)}`)];
  if (!stats.isDirectory()) return [line(await readFile(path, 'utf8'))];
  const lines = [line('/')];
  for (const name of await namesIn(path)) lines.push(...(await snapshotOf(join(path, name), base)));
  return lines;
}

async function modulesOf(root: string): Promise<readonly string[]> {
  const found: string[] = [];
  for (const name of await namesIn(root)) {
    if (name.startsWith('.')) continue;
    if (name.startsWith('@')) {
      found.push(...(await modulesOf(join(root, name))));
      continue;
    }
    const pkg = identity.parse(await readJson(join(root, name, 'package.json')));
    found.push(`${pkg.name}@${pkg.version}`);
  }
  return found.sort();
}

/** `plugins/` does not exist until something is written into it. */
export async function createStageFixture(): Promise<StageFixture> {
  const dir = await mkdtemp(join(tmpdir(), 'kapsle-stage-'));
  const stateDir = join(dir, 'state');
  const pluginsDir = join(stateDir, 'plugins');
  const roots = {
    builtin: join(dir, 'builtin', 'node_modules'),
    system: join(dir, 'system', 'node_modules'),
  };
  const target: StageTarget = { stateDir, roots, kapsleVersion: '1.4.0' };
  const npm = new FakeNpm();
  // Fills the generations a test starts from, so that `npm.runs` holds only the calls under test.
  const world = new FakeNpm();
  let held: ReturnType<typeof tryLock>;

  const addToRoot = (source: 'builtin' | 'system', name: string, kapsle: unknown): Promise<void> =>
    writeText(
      join(roots[source], name, 'package.json'),
      JSON.stringify({ name, version: '1.0.0', kapsle }),
    );

  async function pointer(name: Pointer): Promise<string | undefined> {
    if (!(await namesIn(pluginsDir)).includes(name)) return undefined;
    return relative(pluginsDir, resolve(pluginsDir, await readlink(join(pluginsDir, name))));
  }

  await mkdir(stateDir);
  await addToRoot('builtin', '@kapsle/module-sdk', {
    manifest: 2,
    defines: [{ kind: 'driver', path: './dist/kinds.js' }],
  });

  return {
    pluginsDir,
    target,
    npm,
    addToRoot,
    publish: (name, version, { kapsle, publisher, files = {}, ...lists } = {}) => {
      const pkg = {
        name,
        version,
        files: { ...files, 'package.json': JSON.stringify({ name, version, ...lists, kapsle }) },
        integrity: integrityOf(name, version),
        ...(publisher === undefined ? {} : { publisher }),
      };
      npm.publish(pkg);
      world.publish(pkg);
    },
    watched: (onRun) => ({
      install: async (spec, at, opts) => {
        await onRun(at, opts);
        return npm.install(spec, at, opts);
      },
      remove: async (name, at, opts) => {
        await onRun(at, opts);
        await npm.remove(name, at, opts);
      },
    }),
    writePluginsJson: (text) => writeText(join(pluginsDir, 'plugins.json'), text),

    generation: async (gen, specs) => {
      const at = join(pluginsDir, gen);
      await writeText(join(at, 'package.json'), '{}');
      const packages: Pin[] = [];
      for (const spec of specs) {
        const { name, version, integrity } = await world.install(spec, at, {
          registry: REGISTRY,
          deadlineMs: 1000,
        });
        packages.push({ name, version, integrity });
      }
      await writeText(join(at, 'staged.json'), JSON.stringify({ packages }));
    },
    link: (name, gen) => symlink(gen, join(pluginsDir, name)),
    pointers: async () => ({
      current: await pointer('current'),
      next: await pointer('next'),
      previous: await pointer('previous'),
    }),
    staged: async () => {
      const gen = await pointer('next');
      if (gen === undefined) throw new Error('nothing is staged');
      return gen;
    },
    contents: async (gen) => {
      const at = join(pluginsDir, gen);
      const { packages } = lockJson.parse(await readJson(join(at, 'package-lock.json')));
      return {
        manifest: Object.keys(
          manifestJson.parse(await readJson(join(at, 'package.json'))).dependencies ?? {},
        ).sort(),
        locked: pins
          .parse(
            Object.keys(packages['']?.dependencies ?? {}).map((name) => ({
              ...packages[`node_modules/${name}`],
              name,
            })),
          )
          .sort(byName),
        modules: await modulesOf(join(at, 'node_modules')),
        staged: stagedJson.parse(await readJson(join(at, 'staged.json'))).packages.sort(byName),
      };
    },
    entries: async () => (await namesIn(pluginsDir)).filter((name) => !NOT_LISTED.includes(name)),
    cache: () => namesIn(join(pluginsDir, '.cache')),
    snapshot: async (entry) => {
      const names = entry === undefined ? await namesIn(pluginsDir) : [entry];
      const lines: string[] = [];
      for (const name of names.filter((each) => !NOT_LISTED.includes(basename(each)))) {
        lines.push(...(await snapshotOf(join(pluginsDir, name), pluginsDir)));
      }
      return lines;
    },
    holdLock: async () => {
      await mkdir(pluginsDir, { recursive: true });
      held = tryLock(pluginsDir);
      if (held === undefined) throw new Error('the lock is held already');
      return () => {
        held?.release();
        held = undefined;
      };
    },
    isLockFree: () => {
      const lock = tryLock(pluginsDir);
      lock?.release();
      return lock !== undefined;
    },

    install: (source, { npm: runner = npm, ...decide } = {}) =>
      stageInstall(
        {
          ...target,
          registry: REGISTRY,
          source: typeof source === 'string' ? { npm: { name: source } } : source,
          ...decide,
        },
        { npm: runner },
      ),
    uninstall: (name, { npm: runner = npm, ...decide } = {}) =>
      stageRemoval({ ...target, registry: REGISTRY, name, ...decide }, { npm: runner }),
    dispose: async () => {
      held?.release();
      await rm(dir, { recursive: true, force: true });
    },
  };
}
