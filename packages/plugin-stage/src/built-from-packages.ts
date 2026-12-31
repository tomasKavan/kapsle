import { stat } from 'node:fs/promises';

import { isTarballSpec, readDeclaredTarball } from './declared-tarball.js';
import { readGenerationRecord, unlikeLock } from './generation-record.js';

/** Name → npm spec: `main.plugins.packages`, as declared (04 §9.5). */
export type DeclaredPackages = Readonly<Record<string, string>>;

/** Whether a generation is built from the declared packages, or what differs. */
export type BuiltFromPackages =
  | { readonly built: true }
  /** `names`, sorted: each package that is missing, not declared, or not as declared. */
  | { readonly built: false; readonly kind: 'differs'; readonly names: readonly string[] }
  /**
   * `staged.json` or the lock is missing or unreadable. `names`, sorted: every declared package, so
   * none for `{}`; `reason` names the file.
   */
  | {
      readonly built: false;
      readonly kind: 'unreadable';
      readonly names: readonly string[];
      readonly reason: string;
    };

/**
 * The one rule for `sync` and for drift (04 §9.5): the generation passes `checkGeneration`, has
 * exactly the declared names, each `spec` in its `staged.json` is the declared text, and the
 * `integrity` of each `file:` package is the sha512 of the file as it is now. Only reads.
 *
 * @param generation - its directory, or a link to it. When it does not exist, there is no generation
 * yet: every declared package differs, and `{}` is built.
 */
export async function builtFromPackages(
  generation: string,
  packages: DeclaredPackages,
): Promise<BuiltFromPackages> {
  const declared = new Map(Object.entries(packages));
  const all = [...declared.keys()].sort();
  if (!(await exists(generation))) return differing(all);

  const read = await readGenerationRecord(generation);
  if (!read.ok) return { built: false, kind: 'unreadable', names: all, reason: read.reason };

  const names = new Set(unlikeLock(read.record));
  const staged = new Map(read.record.staged.map((pkg) => [pkg.name, pkg]));
  for (const name of staged.keys()) if (!declared.has(name)) names.add(name);
  for (const [name, spec] of declared) {
    const pkg = staged.get(name);
    if (pkg?.spec !== spec || !(await isAsInstalled(spec, pkg.integrity))) names.add(name);
  }
  return differing([...names].sort());
}

const differing = (names: readonly string[]): BuiltFromPackages =>
  names.length === 0 ? { built: true } : { built: false, kind: 'differs', names };

/** Whether a tarball still has the installed bytes; a package of the registry always does. */
async function isAsInstalled(spec: string, integrity: string): Promise<boolean> {
  if (!isTarballSpec(spec)) return true;
  const tarball = await readDeclaredTarball(spec);
  return tarball.ok && tarball.integrity === integrity;
}

/** Only `ENOENT` is no generation; with another error, reading its files tells why. */
async function exists(path: string): Promise<boolean> {
  try {
    await stat(path);
    return true;
  } catch (error) {
    return !(error instanceof Error && 'code' in error && error.code === 'ENOENT');
  }
}
