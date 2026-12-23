import { checkRules } from './check-rules.js';
import type { DefinitionId } from './definition-id.js';
import { definitionSchema } from './definition-schema.js';
import type { Loaded } from './loaded.js';
import { shapeIssues } from './shape-issues.js';
import type { UnresolvedDefinition } from './unresolved-definition.js';

/** The definition of a parsed file, or every issue of it. */
export function checkDefinition(
  asked: DefinitionId,
  document: unknown,
): Loaded<UnresolvedDefinition> {
  const rules = checkRules(asked, document);
  const shape = definitionSchema.safeParse(document, { reportInput: true });
  if (shape.success && rules.length === 0) {
    const value = shape.data;
    // Checked, and no part of the result.
    delete value.schema;
    delete value.provenance;
    return { ok: true, value };
  }
  // A rule says more than the shape fault at the same path.
  const ruled = new Set(rules.map(({ path }) => JSON.stringify(path)));
  const shaped = shape.success ? [] : shapeIssues(shape.error);
  return {
    ok: false,
    issues: [...rules, ...shaped.filter(({ path }) => !ruled.has(JSON.stringify(path)))],
  };
}
