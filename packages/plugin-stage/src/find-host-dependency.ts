import type { LockPackages } from './package-lock.js';

/** A dependency on `kapsle` or on an `@kapsle/*` package. */
export interface HostDependency {
  /** The package that names it: the one asked about, or one it depends on. */
  readonly owner: string;
  readonly list: (typeof LISTS)[number];
  readonly name: string;
}

const LISTS = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const;
const MODULES = 'node_modules/';

/**
 * The first dependency on the host that the package `name` has, itself or through a package it
 * depends on (04 §9.3). The lock tells more than the disk: it also names what npm left out.
 */
export function findHostDependency(
  packages: LockPackages,
  name: string,
): HostDependency | undefined {
  // The loop also visits the paths added while it runs.
  const paths = new Set([`${MODULES}${name}`]);
  for (const path of paths) {
    for (const list of LISTS) {
      for (const needed of Object.keys(packages[path]?.[list] ?? {})) {
        if (needed === 'kapsle' || needed.startsWith('@kapsle/')) {
          const owner = path.slice(path.lastIndexOf(MODULES) + MODULES.length);
          return { owner, list, name: needed };
        }
        const found = resolveFrom(packages, path, needed);
        if (found !== undefined) paths.add(found);
      }
    }
  }
  return undefined;
}

/** The path of the `name` that the package at `path` would load, as Node looks for it. */
function resolveFrom(packages: LockPackages, path: string, name: string): string | undefined {
  for (let dir = path; dir !== ''; dir = parentOf(dir)) {
    const nested = `${dir}/${MODULES}${name}`;
    if (packages[nested] !== undefined) return nested;
  }
  const top = `${MODULES}${name}`;
  return packages[top] === undefined ? undefined : top;
}

/** `node_modules/a/node_modules/b` → `node_modules/a` → `''`. */
const parentOf = (path: string): string =>
  path.slice(0, Math.max(0, path.lastIndexOf(MODULES) - 1));
