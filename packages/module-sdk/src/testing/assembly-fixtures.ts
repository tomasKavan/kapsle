/**
 * Fixture packages under fixture roots, written to a temp directory, for the tests
 * of plugin assembly (04 §11). Not a fake and not exported by `module-sdk/testing`.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type {
  AssembledPackage,
  Assembly,
  AssemblyInput,
  PluginSource,
} from '../assemble-manifest.js';

export interface FixturePackage {
  /** The `kapsle` key; left out: the `package.json` has none. */
  readonly kapsle?: unknown;
  /** Default `1.0.0`. */
  readonly version?: string;
  /** Path relative to the package → content. */
  readonly files?: Readonly<Record<string, string>>;
}

export interface Fixture {
  /** Writes a package into a root and answers its directory. */
  add(source: PluginSource, name: string, pkg?: FixturePackage): Promise<string>;
  rootPath(source: PluginSource): string;
  /** The built-in owner of the `driver`, `api` and `device` kinds (04 §5.2). */
  addHost(): Promise<string>;
  /** The three roots in their order, with `kapsle` 1.4.0. */
  input(changes?: Partial<AssemblyInput>): AssemblyInput;
  remove(): Promise<void>;
}

const sources: readonly PluginSource[] = ['builtin', 'system', 'user'];

/** A `contributes` entry. */
export const plugin = (kindName: string, id: string): Readonly<Record<string, string>> => ({
  kind: kindName,
  id,
  path: './dist/index.js',
});

/** A `defines` entry. */
export const kind = (name: string): Readonly<Record<string, string>> => ({
  kind: name,
  path: './dist/kinds.js',
});

/** A `kapsle` block of format 2. */
export const block = (
  keys: Readonly<Record<string, unknown>> = {},
): Readonly<Record<string, unknown>> => ({ manifest: 2, ...keys });

export async function createFixture(): Promise<Fixture> {
  const dir = await mkdtemp(join(tmpdir(), 'kapsle-assembly-'));
  const rootPath = (source: PluginSource): string => join(dir, source, 'node_modules');

  async function add(
    source: PluginSource,
    name: string,
    pkg: FixturePackage = {},
  ): Promise<string> {
    const root = join(rootPath(source), name);
    const version = pkg.version ?? '1.0.0';
    const json = { name, version, type: 'module', kapsle: pkg.kapsle };
    const files = { ...pkg.files, 'package.json': JSON.stringify(json) };
    for (const [path, content] of Object.entries(files)) {
      await mkdir(join(root, path, '..'), { recursive: true });
      await writeFile(join(root, path), content);
    }
    return root;
  }

  return {
    add,
    rootPath,
    addHost: () =>
      add('builtin', '@kapsle/module-sdk', {
        kapsle: block({ defines: [kind('driver'), kind('api'), kind('device')] }),
      }),
    input: (changes = {}) => ({
      roots: sources.map((source) => ({ source, path: rootPath(source) })),
      disabled: [],
      kapsleVersion: '1.4.0',
      ...changes,
    }),
    remove: () => rm(dir, { recursive: true, force: true }),
  };
}

/** The found copies of a package, in the order of the roots. */
export const copiesOf = (assembly: Assembly, name: string): readonly AssembledPackage[] =>
  assembly.packages
    .filter((p) => p.name === name)
    .sort((a, b) => sources.indexOf(a.source) - sources.indexOf(b.source));

export const statusOf = (assembly: Assembly, name: string): readonly string[] =>
  copiesOf(assembly, name).map((p) => p.status);

export const detailOf = (assembly: Assembly, name: string): string =>
  copiesOf(assembly, name)
    .map((p) => (p.status === 'active' ? '' : p.detail))
    .join('\n');

/** The ids of a kind in the manifest, sorted. */
export const idsOf = (assembly: Assembly, kindName: string): readonly string[] =>
  [...(assembly.manifest.plugins.get(kindName)?.keys() ?? [])].sort();
