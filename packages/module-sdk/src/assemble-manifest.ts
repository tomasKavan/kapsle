import { claimsOf } from './claims-of.js';
import { findConflicts } from './find-conflicts.js';
import type { FoundPackage } from './found-package.js';
import type { Manifest, ManifestEntry } from './manifest.js';
import { namespaceOf } from './namespace-of.js';
import { namespaceProblem } from './namespace-problem.js';
import type { PackageStatus } from './package-status.js';
import { readPackages } from './read-packages.js';
import { reservedNamespaces } from './reserved-namespaces.js';
import { unmetRequirement } from './unmet-requirement.js';

/** Where a package comes from (04 §9.1). */
export type PluginSource = 'builtin' | 'system' | 'user';

/** One `node_modules` directory to look for packages in. */
export interface PluginRoot {
  readonly source: PluginSource;
  /** A directory that does not exist holds no packages. */
  readonly path: string;
}

/** What assembly is run on. */
export interface AssemblyInput {
  /** In the order of precedence: built-in, system, user (04 §6.1). */
  readonly roots: readonly PluginRoot[];
  /** Names of the packages `plugins.json` disables (04 §9.2). */
  readonly disabled: readonly string[];
  /** The release, which `requires.kapsle` is checked against (04 §3). */
  readonly kapsleVersion: string;
}

/** One found package with a `kapsle` key; a name found in two roots is listed twice. */
export type AssembledPackage = {
  readonly name: string;
  readonly version: string;
  /** The package's directory. */
  readonly root: string;
  readonly source: PluginSource;
  /** Package name → semver range. Like the two below, empty when the `kapsle` block is malformed. */
  readonly requires: Readonly<Record<string, string>>;
  /** The kinds it owns, also when it is not `active`. */
  readonly defines: readonly { readonly kind: string; readonly keptOutside?: true }[];
  /** Its plugins, also when it is not `active`. */
  readonly contributes: readonly { readonly kind: string; readonly id: string }[];
} & (
  | { readonly status: 'active' }
  | { readonly status: Exclude<PackageStatus, 'active'>; readonly detail: string }
);

/** A plugin of an active package whose kind no active package defines (04 §6.1). */
export interface UnknownKindPlugin {
  readonly kind: string;
  readonly id: string;
  readonly package: string;
  readonly detail: string;
}

/** What assembly returns. */
export interface Assembly {
  readonly manifest: Manifest;
  readonly packages: readonly AssembledPackage[];
  readonly unknownKinds: readonly UnknownKindPlugin[];
}

/**
 * Reads the packages of the roots and checks them (04 §6.1, §7). Imports nothing.
 *
 * Rejects when a built-in package has a problem: the daemon must not start.
 */
export async function assembleManifest(input: AssemblyInput): Promise<Assembly> {
  const found = await readPackages(input.roots);
  const dropped = new Map<Found, Dropped>();
  const drop: Drop = (pkg, status, detail) => {
    if (pkg.source === 'builtin') {
      throw builtInError(pkg, detail);
    }
    dropped.set(pkg, { status, detail });
  };

  const candidates: Candidate[] = [];
  const used = new Map<string, Found>();
  const rules = namespaceRules(found);
  for (const pkg of found) {
    const earlier = used.get(pkg.name);
    if (earlier !== undefined) {
      // never fatal, whatever else is wrong with the copy (04 §7)
      const detail = `package \`${pkg.name}\` is already in ${earlier.root}`;
      dropped.set(pkg, { status: 'conflict', detail });
      continue;
    }
    used.set(pkg.name, pkg);

    if (pkg.source !== 'builtin' && input.disabled.includes(pkg.name)) {
      drop(pkg, 'disabled', `package \`${pkg.name}\` is disabled in plugins.json`);
    } else if (!pkg.ok) {
      drop(pkg, 'invalid', pkg.detail);
    } else if (passesAlone(pkg, rules, drop)) {
      candidates.push(pkg);
    }
  }

  const { manifest, unknownKinds } = buildManifest(settle(candidates, input.kapsleVersion, drop));
  const packages = found.map((pkg): AssembledPackage => {
    const { name, version, root, source } = pkg;
    const outcome = dropped.get(pkg) ?? { status: 'active' };
    return Object.freeze({ name, version, root, source, ...declaredBy(pkg), ...outcome });
  });
  return Object.freeze({ manifest, packages: Object.freeze(packages), unknownKinds });
}

type Found = FoundPackage<PluginSource>;
type Candidate = Extract<Found, { readonly ok: true }>;
interface Dropped {
  readonly status: Exclude<PackageStatus, 'active'>;
  readonly detail: string;
}
type Drop = (pkg: Found, status: Dropped['status'], detail: string) => void;

function declaredBy(pkg: Found): Pick<AssembledPackage, 'requires' | 'defines' | 'contributes'> {
  if (!pkg.ok) return { requires: {}, defines: [], contributes: [] };
  const { requires = {}, defines = [], contributes = [] } = pkg.block;
  return {
    requires,
    defines: defines.map(({ kind, keptOutside }) => ({
      kind,
      ...(keptOutside !== undefined && { keptOutside }),
    })),
    contributes: contributes.map(({ kind, id }) => ({ kind, id })),
  };
}

const builtInError = (pkg: Found, detail: string): Error =>
  new Error(`Built-in package \`${pkg.name}\`: ${detail}`);

/** What the namespace check takes from all found packages (04 §4). */
function namespaceRules(found: readonly Found[]) {
  const readable = found.filter((pkg) => pkg.ok);

  // a dropped owner still says how the ids of its kind read; the earliest root wins
  const segments = new Map<string, number | undefined>();
  for (const { kind, namespaceSegment } of readable.flatMap((pkg) => pkg.block.defines ?? [])) {
    if (!segments.has(kind)) {
      segments.set(kind, namespaceSegment);
    }
  }

  const reserved = new Set(reservedNamespaces);
  for (const pkg of readable.filter(({ source }) => source === 'builtin')) {
    for (const { name, kind } of claimsOf(pkg.block)) {
      const segment = kind === undefined ? undefined : segments.get(kind);
      const namespace = namespaceOf(name, segment);
      if (namespace !== undefined) {
        reserved.add(namespace);
      }
    }
  }
  return { reserved, segments };
}

/** The checks of a package that need no other one; drops it when one fails. */
function passesAlone(
  pkg: Candidate,
  rules: ReturnType<typeof namespaceRules>,
  drop: Drop,
): boolean {
  const claims = claimsOf(pkg.block);
  if (pkg.source !== 'builtin' && !pkg.name.startsWith('@kapsle/')) {
    const problem = namespaceProblem(claims, { ...rules, own: pkg.block.namespaces ?? [] });
    if (problem !== undefined) {
      drop(pkg, 'invalid', problem);
      return false;
    }
  }
  const twice = claims.find(({ key }, i) => claims.findIndex((c) => c.key === key) !== i);
  if (twice !== undefined) {
    drop(pkg, 'conflict', `${twice.label} is there twice`);
    return false;
  }
  return true;
}

/** Drops packages until `requires` are met and nothing conflicts (04 §6.1). */
function settle(
  candidates: readonly Candidate[],
  kapsleVersion: string,
  drop: Drop,
): readonly Candidate[] {
  let active = candidates;
  for (;;) {
    const versions = new Map(active.map(({ name, version }) => [name, version]));
    const unmet = new Map<Candidate, string>();
    for (const pkg of active) {
      const detail = unmetRequirement(pkg.block.requires ?? {}, kapsleVersion, versions);
      if (detail !== undefined) {
        unmet.set(pkg, detail);
      }
    }
    // conflicts only once `requires` hold, so a package about to drop takes nobody with it
    const losers = unmet.size > 0 ? unmet : findConflicts(active);
    if (losers.size === 0) {
      return active;
    }
    for (const [pkg, detail] of losers) {
      drop(pkg, unmet.size > 0 ? 'incompatible' : 'conflict', detail);
    }
    active = active.filter((pkg) => !losers.has(pkg));
  }
}

function buildManifest(active: readonly Candidate[]): Pick<Assembly, 'manifest' | 'unknownKinds'> {
  const kinds = new Map<
    string,
    ManifestEntry & { readonly namespaceSegment?: number; readonly keptOutside?: true }
  >();
  for (const { name, version, root, block } of active) {
    for (const { kind, ...where } of block.defines ?? []) {
      kinds.set(kind, Object.freeze({ ...where, package: name, version, root }));
    }
  }

  const plugins = new Map<string, Map<string, ManifestEntry>>();
  const unknownKinds: UnknownKindPlugin[] = [];
  for (const pkg of active) {
    const { name, version, root, block } = pkg;
    for (const { kind, id, ...where } of block.contributes ?? []) {
      if (kinds.has(kind)) {
        const entry = Object.freeze({ ...where, package: name, version, root });
        plugins.set(kind, (plugins.get(kind) ?? new Map<string, ManifestEntry>()).set(id, entry));
        continue;
      }
      const detail = `no active package defines the kind \`${kind}\` of \`${id}\``;
      if (pkg.source === 'builtin') {
        throw builtInError(pkg, detail);
      }
      unknownKinds.push(Object.freeze({ kind, id, package: name, detail }));
    }
  }

  return {
    manifest: Object.freeze({ kinds, plugins }),
    unknownKinds: Object.freeze(unknownKinds),
  };
}
