import { join } from 'node:path';
import { type Assembly, type Issue } from '@kapsle/module-sdk';
import { assembleRoots } from '@kapsle/plugin-stage';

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
  return assembleGeneration(input, 'current');
}

/** As `assemblePlugins`, with the user root of `generation`: `config check` may look at `next`. */
export async function assembleGeneration(
  input: AssemblePluginsInput,
  generation: 'current' | 'next',
): Promise<PluginAssembly> {
  const { builtInRoot, systemRoot, stateDir, kapsleVersion } = input;
  const { pluginsJsonProblem, ...assembly } = await assembleRoots({
    roots: { builtin: builtInRoot, ...(systemRoot === undefined ? {} : { system: systemRoot }) },
    stateDir,
    generation: join(stateDir, 'plugins', generation),
    kapsleVersion,
  });
  return Object.freeze({
    ...assembly,
    issues: Object.freeze(
      pluginsJsonProblem === undefined ? [] : [pluginsJsonIssue(pluginsJsonProblem)],
    ),
  });
}

function pluginsJsonIssue(problem: string): Issue {
  return Object.freeze({
    path: Object.freeze(['main', 'plugins']),
    code: 'rule',
    rule: 'plugins-json-invalid',
    message: Object.freeze({ en: problem }),
  });
}
