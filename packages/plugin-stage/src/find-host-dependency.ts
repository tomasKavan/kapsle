import { posix, resolve } from 'node:path';

import { readLinkedPackage, type DependencyLists, type LockPackages } from './package-lock.js';

/** A dependency on `kapsle` or on an `@kapsle/*` package. */
export interface HostDependency {
  /** The package that names it: the one asked about, or one it depends on. */
  readonly owner: string;
  readonly list: (typeof LISTS)[number];
  /** The key in `list`; not `name` for an alias, a URL or a directory. */
  readonly key: string;
  readonly name: string;
}

/** A package of the generation. */
interface Installed {
  /** Where its files are; for a link, the directory it leads to. */
  readonly path: string;
  /** Its own name, whatever key it is installed under. */
  readonly name: string;
  readonly lists: DependencyLists;
}

const LISTS = ['dependencies', 'peerDependencies', 'optionalDependencies'] as const;
const MODULES = 'node_modules/';

/**
 * The first dependency on the host that the package `name` has in the generation in `dir`, itself
 * or through a package it depends on (04 §9.3). The lock tells more than the disk: it also names
 * what npm left out.
 */
export async function findHostDependency(
  dir: string,
  packages: LockPackages,
  name: string,
): Promise<HostDependency | undefined> {
  // The loop also visits the paths added while it runs.
  const paths = new Set([`${MODULES}${name}`]);
  for (const path of paths) {
    const owner = await readInstalled(dir, packages, path);
    for (const list of LISTS) {
      for (const [key, range] of Object.entries(owner.lists[list] ?? {})) {
        const found = resolveFrom(packages, owner.path, key);
        const installed =
          found === undefined ? undefined : (await readInstalled(dir, packages, found)).name;
        const host = [key, aliasTarget(range), installed].find(isHost);
        if (host !== undefined) return { owner: owner.name, list, key, name: host };
        if (found !== undefined) paths.add(found);
      }
    }
  }
  return undefined;
}

const isHost = (name: string | undefined): boolean =>
  name === 'kapsle' || name?.startsWith('@kapsle/') === true;

/** `npm:@acme/x@^1` → `@acme/x`. npm accepts the prefix in capitals too. */
const aliasTarget = (range: string): string | undefined => /^npm:(@?[^@]+)/i.exec(range)?.[1];

/** The package at `path`, a key of the lock. */
async function readInstalled(
  dir: string,
  packages: LockPackages,
  path: string,
): Promise<Installed> {
  const entry = packages[path] ?? {};
  const key = path.slice(path.lastIndexOf(MODULES) + MODULES.length);
  if (entry.link !== true || entry.resolved === undefined) {
    return { path, name: entry.name ?? key, lists: entry };
  }
  const linked = await readLinkedPackage(resolve(dir, entry.resolved));
  return { path: entry.resolved, name: linked.name ?? key, lists: linked };
}

/** The path of the `name` that the package at `path` would load, as Node looks for it. */
function resolveFrom(packages: LockPackages, path: string, name: string): string | undefined {
  // `dirname` ends at `.`, or at `/` for an absolute path
  for (let at = path; at !== '.' && at !== '/'; at = posix.dirname(at)) {
    const nested = `${at}/${MODULES}${name}`;
    if (packages[nested] !== undefined) return nested;
  }
  const top = `${MODULES}${name}`;
  return packages[top] === undefined ? undefined : top;
}
