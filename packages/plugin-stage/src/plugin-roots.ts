import { join } from 'node:path';
import type { PluginRoot, PluginSettings } from '@kapsle/module-sdk';

/**
 * The roots of 04 §9.1 in the order of precedence, each generation in `generations` a user root. A
 * directory that does not exist holds no packages.
 */
export function pluginRoots(
  roots: Readonly<PluginSettings['roots']>,
  generations: readonly string[],
): readonly PluginRoot[] {
  return [
    { source: 'builtin', path: roots.builtin },
    ...(roots.system === undefined ? [] : [{ source: 'system' as const, path: roots.system }]),
    ...generations.map((dir) => ({ source: 'user' as const, path: join(dir, 'node_modules') })),
  ];
}
