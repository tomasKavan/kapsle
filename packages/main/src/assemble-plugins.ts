import type { Assembly, Issue } from '@kapsle/module-sdk';

/** Where `main` looks for plugin packages (04 §9.1). Directories are paths. */
export interface AssemblePluginsInput {
  /** `kapsle`'s own `node_modules`. */
  readonly builtInRoot: string;
  /** Left out where there is no system root: user mode (basics/01 §3.2). */
  readonly systemRoot?: string;
  /** Holds `plugins/`: `plugins.json` and the user root (04 §9.2). */
  readonly stateDir: string;
  /** The release, which `requires.kapsle` is checked against (04 §3). */
  readonly kapsleVersion: string;
}

/** The assembly, and what `main:config` is to show about it (04 §9.2). */
export interface PluginAssembly extends Assembly {
  /** Code `rule`, with the rule ids of 03 §2.4. */
  readonly issues: readonly Issue[];
}

/**
 * Assembles the plugin manifest from the roots, applying `plugins.json` (04 §6.1, §9).
 *
 * A broken `plugins.json` is not fatal: no system or user package loads, and `issues` says why.
 * Rejects when a built-in package has a problem: the daemon must not start (04 §7).
 */
export function assemblePlugins(input: AssemblePluginsInput): Promise<PluginAssembly> {
  return Promise.reject(new Error(`NotImplemented: assemblePlugins(${input.stateDir})`));
}
