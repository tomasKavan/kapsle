import type { Issue } from '@kapsle/module-sdk';
import { z } from 'zod';

import { checkId } from './check-id.js';
import { checkKind } from './check-kind.js';
import { checkedFile } from './checked-file.js';
import { chipDefinitionSchema } from './chip-definition-schema.js';
import type { ChipDefinition } from './chip-definition.js';
import type { DefinitionId } from './definition-id.js';
import type { Loaded } from './loaded.js';
import { ruleIssue } from './rule-issue.js';

const text = z.string().optional().catch(undefined);
const lenientFeature = z.object({ kind: text, attribute: text }).catch({});

const lenientDocument = z
  .object({ id: text, transport: text, features: z.array(lenientFeature).catch([]) })
  .catch({ features: [] });

/** The chip of a parsed file, or every issue of it (38 §6). */
export function checkChipDefinition(
  asked: DefinitionId,
  document: unknown,
): Loaded<ChipDefinition> {
  return checkedFile(
    checkChipRules(asked, document),
    chipDefinitionSchema.safeParse(document, { reportInput: true }),
  );
}

// Read as far as the document can be read, so they are reported next to faults of its shape.
function checkChipRules(asked: DefinitionId, document: unknown): readonly Issue[] {
  const { id, transport, features } = lenientDocument.parse(document);
  const attributes = new Set<string>();
  const issues = [...checkId(asked, id, transport)];
  for (const [index, { kind, attribute }] of features.entries()) {
    issues.push(...checkKind(kind, index));
    if (attribute === undefined) continue;
    if (attributes.has(attribute)) {
      const path = ['features', index, 'attribute'];
      issues.push(ruleIssue(path, 'hw.attribute', `Attribute "${attribute}" is used twice`));
    }
    attributes.add(attribute);
  }
  return issues;
}
