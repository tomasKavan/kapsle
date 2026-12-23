import { join } from 'node:path';

import { z } from 'zod';

import type { DefinitionId } from './definition-id.js';
import type { HwDefinition } from './hw-definition.js';
import type { LoaderDeps } from './loader-deps.js';

const KIND = 'hw-definition';

const missingFile = z.object({ code: z.literal('ENOENT') });

/**
 * The text of a definition, from the one place its id names (38 §2).
 *
 * @returns `undefined` when there is no plugin or file of the id
 */
export async function readDefinition(
  { id, custom }: DefinitionId,
  { plugins, configDir, readFile }: LoaderDeps,
): Promise<string | undefined> {
  let path: string;
  if (custom) {
    path = join(configDir, 'hw_definitions', `${id}.yaml`);
  } else {
    if (!plugins.has(KIND, id)) return undefined;
    const { file } = await plugins.resolve<HwDefinition>(KIND, id);
    path = join(plugins.locate(KIND, id).root, file);
  }
  try {
    return await readFile(path);
  } catch (error) {
    if (missingFile.safeParse(error).success) return undefined;
    throw error;
  }
}
