import { mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { z } from 'zod';

import { NpmError } from '../npm-error.js';
import { readPackageLock, type LockEntry } from '../package-lock.js';
import type { FakePackage } from './fake-package.js';

const packageJson = z.looseObject({
  name: z.string().optional(),
  dependencies: z.record(z.string(), z.string()).optional(),
});

/** The `package.json` of a generation. Fields not named here are kept. */
interface Manifest {
  readonly name?: string | undefined;
  readonly dependencies?: Readonly<Record<string, string>> | undefined;
}

/** A generation on disk, as npm keeps it (04 §11). */
export interface FakeGeneration {
  readonly manifest: Manifest;
  readonly installed: ReadonlyMap<string, FakePackage>;
}

/** What the generation should hold. */
export interface FakeGenerationContent {
  /** The direct dependencies: name → what `package.json` saves. */
  readonly direct: Readonly<Record<string, string>>;
  readonly packages: readonly FakePackage[];
}

const MODULES = 'node_modules/';

/** Reads the generation in `dir`; a file that is not there counts as empty. */
export async function readFakeGeneration(dir: string): Promise<FakeGeneration> {
  const installed = new Map<string, FakePackage>();
  for (const [path, entry] of Object.entries(await readPackageLock(dir))) {
    const { version, integrity, ...lists } = entry;
    if (!path.startsWith(MODULES) || version === undefined || integrity === undefined) continue;
    const name = path.slice(MODULES.length);
    installed.set(name, { ...lists, name, version, integrity });
  }
  return { manifest: await readManifest(join(dir, 'package.json')), installed };
}

/** Changes the generation in `dir` from `before` to exactly `direct` and `packages`. */
export async function writeFakeGeneration(
  dir: string,
  before: FakeGeneration,
  { direct, packages }: FakeGenerationContent,
): Promise<void> {
  const folder = (name: string): string => join(dir, MODULES, name);
  const staying = new Set(packages.map(({ name }) => name));
  for (const name of before.installed.keys()) {
    if (!staying.has(name)) await rm(folder(name), { recursive: true, force: true });
  }
  for (const { name, files } of packages) {
    if (files !== undefined) await replaceFiles(folder(name), files);
  }

  // JSON leaves out what is undefined.
  const dependencies = Object.keys(direct).length === 0 ? undefined : sorted(direct);
  const { name } = before.manifest;
  // npm leaves an empty root entry out (04 §9.2).
  const isEmpty = name === undefined && dependencies === undefined;
  const root = isEmpty ? undefined : { name, dependencies };
  const entries: Record<string, LockEntry> = {};
  for (const pkg of packages) entries[`${MODULES}${pkg.name}`] = toLockEntry(pkg);
  await writeJson(join(dir, 'package.json'), { ...before.manifest, dependencies });
  await writeJson(join(dir, 'package-lock.json'), {
    lockfileVersion: 3,
    requires: true,
    packages: { '': root, ...sorted(entries) },
  });
}

function toLockEntry(pkg: FakePackage): LockEntry {
  const { version, integrity, dependencies, peerDependencies, optionalDependencies } = pkg;
  return { version, integrity, dependencies, peerDependencies, optionalDependencies };
}

async function readManifest(path: string): Promise<Manifest> {
  try {
    return packageJson.parse(JSON.parse(await readFile(path, 'utf8')));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return {};
    throw new NpmError('npm-failed', `${path} is not readable: ${String(error)}`);
  }
}

async function replaceFiles(
  target: string,
  files: Readonly<Record<string, string>>,
): Promise<void> {
  // An update leaves no file of the old version.
  await rm(target, { recursive: true, force: true });
  await mkdir(target, { recursive: true });
  for (const [path, content] of Object.entries(files)) {
    const file = join(target, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  }
}

const writeJson = (file: string, value: unknown): Promise<void> =>
  writeFile(file, `${JSON.stringify(value, null, 2)}\n`);

/** npm sorts by name. */
const sorted = (record: Readonly<Record<string, unknown>>): Record<string, unknown> =>
  Object.fromEntries(Object.entries(record).sort(([a], [b]) => a.localeCompare(b, 'en')));
