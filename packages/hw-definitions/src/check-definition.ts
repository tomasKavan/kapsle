import { checkRules } from './check-rules.js';
import { checkedFile } from './checked-file.js';
import type { DefinitionId } from './definition-id.js';
import { definitionSchema } from './definition-schema.js';
import type { Loaded } from './loaded.js';
import type { UnresolvedDefinition } from './unresolved-definition.js';

/** The definition of a parsed file, or every issue of it. */
export function checkDefinition(
  asked: DefinitionId,
  document: unknown,
): Loaded<UnresolvedDefinition> {
  return checkedFile(
    checkRules(asked, document),
    definitionSchema.safeParse(document, { reportInput: true }),
  );
}
