import type { ChipDefinition } from './chip-definition.js';
import type { Loaded } from './loaded.js';
import type { LoaderDeps } from './loader-deps.js';

/**
 * Reads and checks one 1-Wire chip file (38 §5, §6, 16 §4). Nothing is left to resolve.
 *
 * @param id `custom/…` is read from the config directory only, any other id from a plugin only
 * @returns new, frozen objects on every call
 */
export function loadChipDefinition(id: string, deps: LoaderDeps): Promise<Loaded<ChipDefinition>> {
  throw new Error(`NotImplemented: loadChipDefinition("${id}") in ${deps.configDir}`);
}
