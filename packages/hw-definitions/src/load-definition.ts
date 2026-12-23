import type { Loaded } from './loaded.js';
import type { LoaderDeps } from './loader-deps.js';
import type { UnresolvedDefinition } from './unresolved-definition.js';

/**
 * Reads one definition file and checks everything that needs no `DeviceType` (38 §5, §6).
 *
 * @param id `custom/…` is read from the config directory only, any other id from a plugin only
 * @returns new, frozen objects on every call
 */
export function loadDefinition(
  id: string,
  deps: LoaderDeps,
): Promise<Loaded<UnresolvedDefinition>> {
  return Promise.reject(new Error(`NotImplemented: loadDefinition("${id}", ${deps.configDir})`));
}
