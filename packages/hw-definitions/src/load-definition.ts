import { checkDefinition } from './check-definition.js';
import { deepFreeze } from './deep-freeze.js';
import { definitionId } from './definition-id.js';
import type { Loaded } from './loaded.js';
import type { LoaderDeps } from './loader-deps.js';
import { parseYaml } from './parse-yaml.js';
import { readDefinition } from './read-definition.js';
import { ruleIssue } from './rule-issue.js';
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
  return deepFreeze(await load(id, deps));
}

async function load(id: string, deps: LoaderDeps): Promise<Loaded<UnresolvedDefinition>> {
  const asked = definitionId(id);
  const text = asked && (await readDefinition(asked, deps));
  if (asked === undefined || text === undefined) {
    return { ok: false, issues: [ruleIssue([], 'hw.not-found', `No definition "${id}"`)] };
  }
  const document = parseYaml(text);
  return document.ok ? checkDefinition(asked, document.value) : document;
}
