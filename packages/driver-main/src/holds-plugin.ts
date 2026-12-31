import type { AssembledPackage, Assembly } from '@kapsle/module-sdk';

import type { PluginName } from './used-plugins.js';

/** Whether `pkg` has the plugin. The active package wins; without one, each that names it has it. */
export function holdsPlugin(
  { manifest }: Assembly,
  pkg: AssembledPackage,
  { kind, id }: PluginName,
): boolean {
  const active = manifest.plugins.get(kind)?.get(id);
  if (active !== undefined) return active.root === pkg.root;
  return pkg.contributes.some((plugin) => plugin.kind === kind && plugin.id === id);
}
