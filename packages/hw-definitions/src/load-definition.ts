import { checkDefinition } from './check-definition.js';
import { deepFreeze } from './deep-freeze.js';
import type { Loaded } from './loaded.js';
import type { LoaderDeps } from './loader-deps.js';
import { readDocument } from './read-document.js';
import type { UnresolvedDefinition } from './unresolved-definition.js';

/**
 * Reads one definition file and checks everything that needs no `DeviceType` (38 §5, §6).
 *
 * @param id `custom/…` is read from the config directory only, any other id from a plugin only
 * @returns new, frozen objects on every call
 */
export async function loadDefinition(
  id: string,
  deps: LoaderDeps,
): Promise<Loaded<UnresolvedDefinition>> {
  const read = await readDocument(id, deps);
  return deepFreeze(read.ok ? checkDefinition(read.value.asked, read.value.document) : read);
}
