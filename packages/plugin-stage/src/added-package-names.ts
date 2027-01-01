import { assembleManifest, type PluginRoot } from '@kapsle/module-sdk';

/** The names in the system and user roots, each once: what a broken `plugins.json` disables. */
export async function addedPackageNames(
  roots: readonly PluginRoot[],
  kapsleVersion: string,
): Promise<readonly string[]> {
  // without the built-in root nothing is fatal
  const added = roots.filter(({ source }) => source !== 'builtin');
  const { packages } = await assembleManifest({ roots: added, disabled: [], kapsleVersion });
  return [...new Set(packages.map(({ name }) => name))];
}
