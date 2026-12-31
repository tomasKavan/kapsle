import { join } from 'node:path';
import {
  assembleManifest,
  type Assembly,
  type PluginRoot,
  type PluginSettings,
} from '@kapsle/module-sdk';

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
  const { roots, stateDir, generation, kapsleVersion } = input;
  const builtIn: PluginRoot = { source: 'builtin', path: roots.builtin };
  const added: readonly PluginRoot[] = [
    ...(roots.system === undefined ? [] : [{ source: 'system' as const, path: roots.system }]),
    { source: 'user', path: join(generation, 'node_modules') },
  ];
  const all = [builtIn, ...added];

  const file = await readPluginsJson(stateDir);
  if (file.ok) return assembleManifest({ roots: all, disabled: file.disabled, kapsleVersion });

  // without the built-in root nothing is fatal, so this only lists the names to disable
  const { packages } = await assembleManifest({ roots: added, disabled: [], kapsleVersion });
  const disabled = packages.map(({ name }) => name);
  const assembly = await assembleManifest({ roots: all, disabled, kapsleVersion });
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
