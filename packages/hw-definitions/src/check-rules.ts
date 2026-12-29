import type { Issue } from '@kapsle/module-sdk';
import { z } from 'zod';

import { checkBlocks } from './check-blocks.js';
import { checkFeatures } from './check-features.js';
import { checkId } from './check-id.js';
import type { DefinitionId } from './definition-id.js';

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
  return [
    ...checkId(asked, id, transport),
    ...checkBlocks(blocks),
    ...checkFeatures(features, groups),
  ];
}
