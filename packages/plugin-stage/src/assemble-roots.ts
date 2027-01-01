import { assembleManifest, type Assembly, type PluginSettings } from '@kapsle/module-sdk';

import { addedPackageNames } from './added-package-names.js';
import { pluginRoots } from './plugin-roots.js';
import { readPluginsJson } from './read-plugins-json.js';

/** The packages a daemon would have: three roots and `plugins.json` (04 §9.1, §9.2). */
export interface AssembleRootsInput {
  readonly roots: Readonly<PluginSettings['roots']>;
  /** Holds `plugins/plugins.json`. */
  readonly stateDir: string;
  /** The directory of the generation that is the user root; it need not exist. */
  readonly generation: string;
  /** The release, which `requires.kapsle` is checked against (04 §3). */
  readonly kapsleVersion: string;
}

/** An assembly with `plugins.json` applied. */
export interface RootsAssembly extends Assembly {
  /** Why `plugins.json` is broken; every system and user package is then `disabled` (04 §9.2). */
  readonly pluginsJsonProblem?: string;
}

/**
 * Runs assembly over the roots with the `disabled` list of `plugins.json` (04 §6.1).
 *
 * Rejects when a built-in package has a problem (04 §7).
 */
export async function assembleRoots(input: AssembleRootsInput): Promise<RootsAssembly> {
  const { stateDir, generation, kapsleVersion } = input;
  const roots = pluginRoots(input.roots, [generation]);

  const file = await readPluginsJson(stateDir);
  if (file.ok) return assembleManifest({ roots, disabled: file.disabled, kapsleVersion });

  const disabled = await addedPackageNames(roots, kapsleVersion);
  const assembly = await assembleManifest({ roots, disabled, kapsleVersion });
  const problem = `plugins.json is broken, so no system or user package is loaded: ${file.reason}`;
  return Object.freeze({
    ...assembly,
    packages: Object.freeze(
      assembly.packages.map((pkg) =>
        pkg.status === 'disabled' ? Object.freeze({ ...pkg, detail: problem }) : pkg,
      ),
    ),
    pluginsJsonProblem: problem,
  });
}
