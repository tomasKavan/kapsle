// What the tests of the `packages` reading (03 §2.3, §2.5) start from: fixture packages in the
// three roots of 04 §9.1 in a temp directory, generations filled by `FakeNpm`, and the driver.
import { mkdir, mkdtemp, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import type { ControlSnapshot, PluginSettings } from '@kapsle/module-sdk';
import type { FakePluginRegistry } from '@kapsle/module-sdk/testing';
import type { NpmRunner } from '@kapsle/plugin-stage';
import { FakeNpm } from '@kapsle/plugin-stage/testing';
import { z } from 'zod';

import { boot, emitted, read, type Booted } from './main-fixtures.js';

type Text = Readonly<Record<string, string>>;

export interface ShownPlugin {
  readonly kind: string;
  readonly id: string;
  readonly label?: Text | undefined;
  readonly status: string;
  readonly detail?: string | undefined;
  readonly keptOutside?: boolean | undefined;
}

export interface ShownPackage {
  readonly name: string;
  readonly version: string;
  readonly source: string;
  readonly status: string;
  readonly detail?: string | undefined;
  readonly pending?: string | undefined;
  readonly next?: string | undefined;
  readonly requires: Text;
  readonly defines: readonly { readonly kind: string; readonly label?: Text | undefined }[];
  readonly usedBy: readonly string[];
  readonly plugins: readonly ShownPlugin[];
}

/** The reading as a client gets it (03 §2.3). */
export interface ShownPackages {
  readonly pending: boolean;
  readonly hasPrevious: boolean;
  readonly locked: boolean;
  readonly declared?: Text | undefined;
  readonly list: readonly ShownPackage[];
}

const text = z.record(z.string(), z.string());

/** Strict, so a key the design does not have fails the test. */
const pluginInfo: z.ZodType<ShownPlugin> = z.strictObject({
  kind: z.string(),
  id: z.string(),
  label: text.optional(),
  status: z.string(),
  detail: z.string().optional(),
  keptOutside: z.boolean().optional(),
});

const packageInfo: z.ZodType<ShownPackage> = z.strictObject({
  name: z.string(),
  version: z.string(),
  source: z.string(),
  status: z.string(),
  detail: z.string().optional(),
  pending: z.string().optional(),
  next: z.string().optional(),
  requires: text,
  defines: z.array(z.strictObject({ kind: z.string(), label: text.optional() })),
  usedBy: z.array(z.string()),
  plugins: z.array(pluginInfo),
});

const packagesReading: z.ZodType<ShownPackages> = z.strictObject({
  pending: z.boolean(),
  hasPrevious: z.boolean(),
  locked: z.boolean(),
  declared: text.optional(),
  list: z.array(packageInfo),
});

export interface PackageContent {
  /** The `kapsle` key; none when left out. */
  readonly kapsle?: unknown;
  readonly dependencies?: Readonly<Record<string, string>>;
  /** Of a published version; a root knows none. */
  readonly publisher?: string;
  /** Besides the `package.json`. */
  readonly files?: Readonly<Record<string, string>>;
}

/** A `contributes` entry. */
export const plugin = (kind: string, id: string): object => ({
  kind,
  id,
  path: './dist/index.js',
});

/** A `defines` entry. */
export const kind = (name: string, more: object = {}): object => ({
  kind: name,
  path: './dist/kinds.js',
  ...more,
});

/** The `kapsle` key of a built-in or `@kapsle/*` package. */
export const block = (keys: object = {}): object => ({ manifest: 2, ...keys });

/** The `kapsle` key of a plugin package with the driver `<namespace>.one`. */
export const pluginBlock = (namespace: string, more: object = {}): object =>
  block({
    namespaces: [namespace],
    contributes: [plugin('driver', `${namespace}.one`)],
    ...more,
  });

/** The integrity of a published version. */
export const integrityOf = (name: string, version: string): string => `sha512-${name}-${version}`;

/** An npm run that waits. */
export interface PausedNpm {
  /** Resolves when the driver runs npm. */
  readonly started: Promise<void>;
  resume(): void;
}

export type Pointer = 'current' | 'next' | 'previous';

export interface PackagesFixture {
  readonly stateDir: string;
  readonly pluginsDir: string;
  /** The npm of the driver; `runs` holds only what the driver ran. */
  readonly npm: FakeNpm;
  /** `npm`, as the driver gets it: `pauseNpm` holds it up. */
  readonly runner: NpmRunner;
  /** Release 1.4.0; the built-in root owns the kinds `driver`, `api` and `device`. */
  readonly settings: PluginSettings;
  /** Writes a package of version 1.0.0 into the built-in or the system root. */
  addToRoot(source: 'builtin' | 'system', name: string, content: PackageContent): Promise<void>;
  /** Every run of the driver waits from now on, until `resume`. */
  pauseNpm(): PausedNpm;
  /** Makes a version known to the registry. */
  publish(name: string, version: string, content?: PackageContent): void;
  /** Points `pointer` at a new generation with these packages (`name@version`). */
  generation(pointer: Pointer, specs: readonly string[]): Promise<void>;
  /** Activates `next`, as a start of the daemon does (04 §9.2). Needs a `current`. */
  promote(): Promise<void>;
  /** Removes `next`, as `discardStaged` does. */
  unstage(): Promise<void>;
  /** Writes `plugins.json` with exactly this text. */
  pluginsJson(content: string): Promise<void>;
  disable(...names: readonly string[]): Promise<void>;
  dispose(): Promise<void>;
}

async function write(path: string, content: string): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, content);
}

/** A promise that `give` resolves. */
function signal(): { readonly given: Promise<void>; readonly give: () => void } {
  let give = (): void => undefined;
  const given = new Promise<void>((resolve) => {
    give = resolve;
  });
  return { given, give };
}

/** What a package holds. */
export const filesOf = (
  name: string,
  version: string,
  { kapsle, dependencies, files }: PackageContent,
): Record<string, string> => ({
  ...files,
  'package.json': JSON.stringify({ name, version, type: 'module', dependencies, kapsle }),
});

/** `plugins/` does not exist until something is written into it. */
export async function createPackagesFixture(): Promise<PackagesFixture> {
  const dir = await mkdtemp(join(tmpdir(), 'kapsle-packages-'));
  const stateDir = join(dir, 'state');
  const pluginsDir = join(stateDir, 'plugins');
  const roots = {
    builtin: join(dir, 'builtin', 'node_modules'),
    system: join(dir, 'system', 'node_modules'),
  };
  const npm = new FakeNpm();
  // Fills the generations a test starts from.
  const world = new FakeNpm();
  let beforeRun = (): Promise<void> => Promise.resolve();
  const runner: NpmRunner = {
    install: async (spec, at, opts) => {
      await beforeRun();
      return npm.install(spec, at, opts);
    },
    remove: async (name, at, opts) => {
      await beforeRun();
      await npm.remove(name, at, opts);
    },
  };
  let generations = 0;

  const addToRoot: PackagesFixture['addToRoot'] = async (source, name, content) => {
    for (const [path, file] of Object.entries(filesOf(name, '1.0.0', content))) {
      await write(join(roots[source], name, path), file);
    }
  };
  const pluginsJson = (content: string): Promise<void> =>
    write(join(pluginsDir, 'plugins.json'), content);

  await mkdir(stateDir);
  await addToRoot('builtin', '@kapsle/module-sdk', {
    kapsle: block({ defines: [kind('driver'), kind('api'), kind('device')] }),
  });

  return {
    stateDir,
    pluginsDir,
    npm,
    runner,
    pauseNpm: () => {
      const started = signal();
      const resumed = signal();
      beforeRun = () => {
        started.give();
        return resumed.given;
      };
      return {
        started: started.given,
        resume: () => {
          beforeRun = () => Promise.resolve();
          resumed.give();
        },
      };
    },
    settings: {
      registry: 'https://registry.test',
      locked: false,
      roots,
      kapsleVersion: '1.4.0',
    },
    addToRoot,
    publish: (name, version, content = {}) => {
      const { publisher } = content;
      const pkg = {
        name,
        version,
        files: filesOf(name, version, content),
        integrity: integrityOf(name, version),
        ...(publisher !== undefined && { publisher }),
      };
      npm.publish(pkg);
      world.publish(pkg);
    },
    generation: async (pointer, specs) => {
      generations += 1;
      const name = `gen-${String(generations).padStart(4, '0')}`;
      const at = join(pluginsDir, name);
      await write(join(at, 'package.json'), '{}');
      const packages: { name: string; version: string; integrity: string }[] = [];
      for (const spec of specs) {
        const installed = await world.install(spec, at, {
          registry: 'https://registry.test',
          deadlineMs: 1000,
        });
        const { name: pkg, version, integrity } = installed;
        packages.push({ name: pkg, version, integrity });
      }
      await write(join(at, 'staged.json'), JSON.stringify({ packages }));
      await rm(join(pluginsDir, pointer), { force: true });
      await symlink(name, join(pluginsDir, pointer));
    },
    promote: async () => {
      const at = (pointer: Pointer): string => join(pluginsDir, pointer);
      await rename(at('current'), at('previous'));
      await rename(at('next'), at('current'));
    },
    unstage: () => rm(join(pluginsDir, 'next')),
    pluginsJson,
    disable: (...names) => pluginsJson(JSON.stringify({ disabled: names })),
    dispose: () => rm(dir, { recursive: true, force: true }),
  };
}

/** The driver over the packages of `fx`. */
export const bootPackages = (
  fx: PackagesFixture,
  snapshot: Partial<ControlSnapshot> = {},
  registry?: FakePluginRegistry,
): Promise<Booted> =>
  boot({ plugins: fx.settings, ...snapshot }, registry, fx.stateDir, { npm: fx.runner });

/** A `GET` of the reading. */
export const packages = async (booted: Booted): Promise<ShownPackages> =>
  packagesReading.parse(await read(booted, 'packages'));

/** The last value subscribers of the reading got. */
export function lastEmitted(booted: Booted): ShownPackages {
  const value = emitted(booted, 'packages').at(-1);
  if (value === undefined) throw new Error('packages emitted nothing');
  return packagesReading.parse(value);
}

/** The one package of that name; throws when there is none or more. */
export function named({ list }: ShownPackages, name: string): ShownPackage {
  const [found, ...more] = list.filter((pkg) => pkg.name === name);
  if (found === undefined || more.length > 0) {
    throw new Error(`${String(found === undefined ? 0 : more.length + 1)} packages named ${name}`);
  }
  return found;
}

/** The plugin of the package `name`. */
export function pluginOf(
  reading: ShownPackages,
  name: string,
  kindName: string,
  id: string,
): ShownPlugin {
  const found = named(reading, name).plugins.find((p) => p.kind === kindName && p.id === id);
  if (found === undefined) throw new Error(`${name} shows no ${kindName} ${id}`);
  return found;
}
