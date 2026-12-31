import { access } from 'node:fs/promises';
import { join } from 'node:path';

import { readPackageLock } from '@kapsle/plugin-stage';

import type { PackageChange } from './package-report.js';

const MODULES = 'node_modules/';

async function isInstalled(path: string): Promise<boolean> {
  try {
    await access(path);
    return true;
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return false;
    throw error;
  }
}

/** The versions of each package in a generation: npm nests a second one of the same name. */
async function installedVersions(dir: string): Promise<ReadonlyMap<string, ReadonlySet<string>>> {
  const found = new Map<string, Set<string>>();
  for (const [path, { name, version }] of Object.entries(await readPackageLock(dir))) {
    const at = path.lastIndexOf(MODULES);
    // the generation itself, or a link, which has no version
    if (at < 0 || version === undefined) continue;
    // the lock also lists an optional package that npm left out on this machine (04 §9.3)
    if (!(await isInstalled(join(dir, path)))) continue;
    const key = name ?? path.slice(at + MODULES.length);
    found.set(key, (found.get(key) ?? new Set<string>()).add(version));
  }
  return found;
}

/**
 * Every package that differs between two generations, dependencies too (03 §2.5).
 *
 * @param running - the directory of the generation that runs; it need not exist
 * @param staged - the directory of the generation the restart would activate
 */
export async function packageChanges(
  running: string,
  staged: string,
): Promise<readonly PackageChange[]> {
  const before = await installedVersions(running);
  const after = await installedVersions(staged);
  return [...new Set([...after.keys(), ...before.keys()])].flatMap((name) => {
    const old = before.get(name) ?? new Set<string>();
    const now = after.get(name) ?? new Set<string>();
    const gone = [...old].filter((version) => !now.has(version));
    const added = [...now].filter((version) => !old.has(version));
    return Array.from({ length: Math.max(gone.length, added.length) }, (_, i): PackageChange => {
      const from = gone[i];
      const to = added[i];
      return { name, ...(from !== undefined && { from }), ...(to !== undefined && { to }) };
    });
  });
}
