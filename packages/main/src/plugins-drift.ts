import type { Issue } from '@kapsle/module-sdk';

import type { MainConfig } from './main-config.js';

/**
 * The issue `plugins-drift` when `current` is not built from the declared `packages`, else
 * `undefined`, also when none are declared (04 §9.5). For the start, after promotion.
 *
 * Its path is `['main', 'plugins', 'packages']`; its message names the packages that differ.
 */
export function pluginsDrift(
  stateDir: string,
  { packages }: MainConfig['plugins'],
): Promise<Issue | undefined> {
  return Promise.reject(
    new Error(`NotImplemented: ${stateDir}, ${String(Object.keys(packages ?? {}).length)}`),
  );
}
