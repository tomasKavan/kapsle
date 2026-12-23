import type { Manifest } from './manifest.js';
import type { PackageStatus } from './package-status.js';

/** Where a package comes from (04 §9.1). */
export type PluginSource = 'builtin' | 'system' | 'user';

/** One `node_modules` directory to look for packages in. */
export interface PluginRoot {
  readonly source: PluginSource;
  /** A directory that does not exist holds no packages. */
  readonly path: string;
}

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
export function assembleManifest(input: AssemblyInput): Promise<Assembly> {
  return Promise.reject(new Error('NotImplemented', { cause: input }));
}
