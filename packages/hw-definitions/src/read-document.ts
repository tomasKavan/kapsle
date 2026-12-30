import { definitionId, type DefinitionId } from './definition-id.js';
import type { Loaded } from './loaded.js';
import type { LoaderDeps } from './loader-deps.js';
import { parseYaml } from './parse-yaml.js';
import { readDefinition } from './read-definition.js';
import { ruleIssue } from './rule-issue.js';

/** The tree of the file of an id, with the id taken apart; `hw.not-found` or `hw.yaml` otherwise. */
export async function readDocument(
  id: string,
  deps: LoaderDeps,
): Promise<Loaded<{ readonly asked: DefinitionId; readonly document: unknown }>> {
  const asked = definitionId(id);
  const text = asked && (await readDefinition(asked, deps));
  if (asked === undefined || text === undefined) {
    return { ok: false, issues: [ruleIssue([], 'hw.not-found', `No definition "${id}"`)] };
  }
  const parsed = parseYaml(text);
  return parsed.ok ? { ok: true, value: { asked, document: parsed.value } } : parsed;
}
