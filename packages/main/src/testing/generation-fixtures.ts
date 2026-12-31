/**
 * The user root of 04 §9.2, written to a temp directory, for the tests of promotion
 * (04 §11).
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
  utimes,
  writeFile,
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';

/** A user package, as `staged.json` and the lock file record it. */
export interface PinnedPackage {
  readonly name: string;
  readonly version: string;
  readonly integrity: string;
}

/** With the `spec` that only `sync` writes (04 §9.5). */
export interface StagedPackage extends PinnedPackage {
  readonly spec?: string;
}

export interface GenerationContent {
  /** The root `dependencies` of the generation, with their `node_modules/<name>` lock entries. */
  readonly packages: readonly PinnedPackage[];
  /** Lock entries that are no root dependency. */
  readonly transitive?: readonly PinnedPackage[];
  /** The packages of `staged.json`; `packages` when left out, no file when `null`. */
  readonly staged?: readonly StagedPackage[] | null;
  /** `false` leaves the root entry `""` out of the lock, as npm does without user packages. */
  readonly rootEntry?: false;
}

export type Pointer = 'current' | 'next' | 'previous';

export interface GenerationFixture {
  readonly stateDir: string;
  readonly pluginsDir: string;
  /** Writes a whole generation `plugins/<gen>`, without touching any link. */
  generation(gen: string, content: GenerationContent): Promise<void>;
  link(pointer: Pointer, gen: string): Promise<void>;
  /** The generation the link points at; `undefined` when there is no link. */
  target(pointer: Pointer): Promise<string | undefined>;
  /** The names in `plugins/`, sorted, the files of the lock left out. */
  entries(): Promise<readonly string[]>;
  /** A `.building-*` directory last written at `modified`. */
  building(name: string, modified: Date): Promise<void>;
  /** Holds the lock of 04 §9.3 as another staging would; returns the release. */
  holdLock(): Promise<() => void>;
  /** Every path under the state dir, with its link target or content and its write time. */
  snapshot(): Promise<readonly string[]>;
  remove(): Promise<void>;
}

/** The files of the generation, by name; a test may overwrite one. */
export const LOCK_FILE = 'package-lock.json';
export const STAGED_FILE = 'staged.json';

/** The lock of 04 §9.3, and the journal SQLite keeps next to it while it is held. */
const LOCK_FILES = ['.lock', '.lock-journal'];

const dependenciesOf = (packages: readonly PinnedPackage[]): Record<string, string> =>
  Object.fromEntries(packages.map(({ name, version }) => [name, version]));

const lockEntriesOf = (packages: readonly PinnedPackage[]): Record<string, object> =>
  Object.fromEntries(
    packages.map(({ name, version, integrity }) => [
      `node_modules/${name}`,
      { version, integrity },
    ]),
  );

/** In a temp directory of its own, or in the state dir of another fixture. */
export async function createGenerationFixture(at?: string): Promise<GenerationFixture> {
  const stateDir = at ?? (await mkdtemp(join(tmpdir(), 'kapsle-generations-')));
  const pluginsDir = join(stateDir, 'plugins');

  async function generation(gen: string, content: GenerationContent): Promise<void> {
    const { packages, transitive = [], staged = packages, rootEntry = true } = content;
    const dir = join(pluginsDir, gen);
    const root = packages.length === 0 ? {} : { dependencies: dependenciesOf(packages) };
    await mkdir(join(dir, 'node_modules'), { recursive: true });
    await writeFile(join(dir, 'package.json'), JSON.stringify(root));
    await writeFile(
      join(dir, LOCK_FILE),
      JSON.stringify({
        lockfileVersion: 3,
        packages: {
          ...(rootEntry ? { '': root } : {}),
          ...lockEntriesOf([...packages, ...transitive]),
        },
      }),
    );
    if (staged !== null) {
      await writeFile(join(dir, STAGED_FILE), JSON.stringify({ packages: staged }));
    }
  }

  async function target(pointer: Pointer): Promise<string | undefined> {
    const path = join(pluginsDir, pointer);
    const found = await lstat(path).catch(() => undefined);
    if (found === undefined) return undefined;
    return relative(pluginsDir, join(pluginsDir, await readlink(path)));
  }

  async function snapshot(dir: string = stateDir): Promise<string[]> {
    const lines: string[] = [];
    for (const name of (await readdir(dir)).sort()) {
      const path = join(dir, name);
      const stats = await lstat(path);
      const what = stats.isSymbolicLink()
        ? `-> ${await readlink(path)}`
        : stats.isFile()
          ? await readFile(path, 'utf8')
          : '/';
      lines.push(`${relative(stateDir, path)} ${what} ${String(stats.mtimeMs)}`);
      if (stats.isDirectory()) lines.push(...(await snapshot(path)));
    }
    return lines;
  }

  return {
    stateDir,
    pluginsDir,
    generation,
    link: (pointer, gen) => symlink(gen, join(pluginsDir, pointer)),
    target,
    entries: async () =>
      (await readdir(pluginsDir)).filter((name) => !LOCK_FILES.includes(name)).sort(),
    building: async (name, modified) => {
      const dir = join(pluginsDir, name);
      await mkdir(join(dir, 'node_modules'), { recursive: true });
      await writeFile(join(dir, 'package.json'), '{}');
      // the directory last: writing into it moves its time
      await utimes(join(dir, 'package.json'), modified, modified);
      await utimes(join(dir, 'node_modules'), modified, modified);
      await utimes(dir, modified, modified);
    },
    holdLock: async () => {
      await mkdir(pluginsDir, { recursive: true });
      const db = new DatabaseSync(join(pluginsDir, '.lock'), { timeout: 0 });
      db.exec('BEGIN EXCLUSIVE');
      return () => {
        db.close();
      };
    },
    snapshot: () => snapshot(),
    remove: () => rm(stateDir, { recursive: true, force: true }),
  };
}
