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
  readonly version?: string | undefined;
  readonly integrity?: string | undefined;
}

/**
 * `packages` of a `package-lock.json`. The key of the generation itself is `""`, which npm leaves
 * out when nothing is installed (04 §9.2); every other key is a `node_modules/…` path.
 */
export type LockPackages = Readonly<Record<string, LockEntry>>;

const ranges = z.record(z.string(), z.string()).optional();
const lists = { dependencies: ranges, peerDependencies: ranges, optionalDependencies: ranges };

/** Parses the lists of a `package.json`. */
export const dependencyLists: z.ZodType<DependencyLists> = z.object(lists);

const lockEntry = z.object({
  ...lists,
  version: z.string().optional(),
  integrity: z.string().optional(),
});
const lockJson = z.object({ packages: z.record(z.string(), lockEntry) });

/** What the lock of the generation in `dir` records; nothing while it has no lock. */
export async function readPackageLock(dir: string): Promise<LockPackages> {
  const path = join(dir, 'package-lock.json');
  try {
    return lockJson.parse(JSON.parse(await readFile(path, 'utf8'))).packages;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return {};
    throw new NpmError('npm-failed', `${path} is not readable: ${String(error)}`);
  }
}
