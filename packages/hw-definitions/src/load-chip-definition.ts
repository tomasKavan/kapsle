import { checkChipDefinition } from './check-chip-definition.js';
import type { ChipDefinition } from './chip-definition.js';
import { deepFreeze } from './deep-freeze.js';
import type { Loaded } from './loaded.js';
import type { LoaderDeps } from './loader-deps.js';
import { readDocument } from './read-document.js';

/**
 * Reads and checks one 1-Wire chip file (38 §5, §6, 16 §4). Nothing is left to resolve.
 *
 * @param id `custom/…` is read from the config directory only, any other id from a plugin only
 * @returns new, frozen objects on every call
 */
export async function loadChipDefinition(
  id: string,
  deps: LoaderDeps,
): Promise<Loaded<ChipDefinition>> {
  const read = await readDocument(id, deps);
  return deepFreeze(read.ok ? checkChipDefinition(read.value.asked, read.value.document) : read);
}
