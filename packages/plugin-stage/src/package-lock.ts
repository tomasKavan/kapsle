import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

import { NpmError } from './npm-error.js';

type Ranges = Readonly<Record<string, string>>;

/** The dependency lists a `package.json` and an entry of the lock have in common: name → range. */
export interface DependencyLists {
  readonly dependencies?: Ranges | undefined;
  readonly peerDependencies?: Ranges | undefined;
  readonly optionalDependencies?: Ranges | undefined;
}

/** One package in the lock. */
export interface LockEntry extends DependencyLists {
  /** Its own name, only when it is installed under another one. */
  readonly name?: string | undefined;
  readonly version?: string | undefined;
  readonly integrity?: string | undefined;
  /** It links to the directory `resolved`, whose name and lists the lock does not have. */
  readonly link?: boolean | undefined;
  readonly resolved?: string | undefined;
}

/**
 * `packages` of a `package-lock.json`. The key of the generation itself is `""`, which npm leaves
 * out when nothing is installed (04 §9.2); every other key is the path of a package or of a link.
 */
export type LockPackages = Readonly<Record<string, LockEntry>>;

/** What the `package.json` of a linked directory tells. */
export interface LinkedPackage extends DependencyLists {
  readonly name?: string | undefined;
}

const ranges = z.record(z.string(), z.string()).optional();
const lists = { dependencies: ranges, peerDependencies: ranges, optionalDependencies: ranges };

/** Parses the lists of a `package.json`. */
export const dependencyLists: z.ZodType<DependencyLists> = z.object(lists);

const linkedPackage = z.object({ ...lists, name: z.string().optional() });
const lockEntry = linkedPackage.extend({
  version: z.string().optional(),
  integrity: z.string().optional(),
  link: z.boolean().optional(),
  resolved: z.string().optional(),
});
const lockJson = z.object({ packages: z.record(z.string(), lockEntry) });

/** What the lock of the generation in `dir` records; nothing while it has no lock. */
export async function readPackageLock(dir: string): Promise<LockPackages> {
  return (await readJson(join(dir, 'package-lock.json'), lockJson))?.packages ?? {};
}

/** Reads the `package.json` in `dir`, the target of a link; empty when there is none. */
export async function readLinkedPackage(dir: string): Promise<LinkedPackage> {
  return (await readJson(join(dir, 'package.json'), linkedPackage)) ?? {};
}

/** `undefined` when there is no such file. */
async function readJson<T>(path: string, schema: z.ZodType<T>): Promise<T | undefined> {
  try {
    // Node and npm accept a byte order mark
    return schema.parse(JSON.parse((await readFile(path, 'utf8')).replace(/^\uFEFF/, '')));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw new NpmError('npm-failed', `${path} is not readable: ${String(error)}`);
  }
}
