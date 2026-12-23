import type { Issue } from '@kapsle/module-sdk';
import { z } from 'zod';

import { checkBlocks } from './check-blocks.js';
import { checkFeatures } from './check-features.js';
import type { DefinitionId } from './definition-id.js';
import { ruleIssue } from './rule-issue.js';

const text = z.string().optional().catch(undefined);
const list = z.array(z.unknown()).catch([]);

const lenientDocument = z
  .object({ id: text, transport: text, blocks: list, groups: list, features: list })
  .catch({ blocks: [], groups: [], features: [] });

/**
 * The load checks of 38 §6. They read the document as far as it can be read, so they are reported
 * next to faults of its shape.
 */
export function checkRules(asked: DefinitionId, document: unknown): readonly Issue[] {
  const { id, transport, blocks, groups, features } = lenientDocument.parse(document);
  const issues: Issue[] = [];
  if (id !== undefined && id !== asked.id) {
    issues.push(ruleIssue(['id'], 'hw.id', `The id must be "${asked.id}"`));
  }
  if (transport !== undefined && transport !== asked.transport) {
    issues.push(ruleIssue(['transport'], 'hw.id', `The transport must be "${asked.transport}"`));
  }
  return [...issues, ...checkBlocks(blocks), ...checkFeatures(features, groups)];
}
