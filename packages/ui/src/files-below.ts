import { readdir } from 'node:fs/promises';
import { join } from 'node:path';

/**
 * Every file in `dir` and below it, as absolute paths. A symbolic link is left out: it may lead out
 * of the directory.
 */
export async function filesBelow(dir: string): Promise<readonly string[]> {
  const entries = await readdir(dir, { recursive: true, withFileTypes: true });
  return entries
    .filter((entry) => entry.isFile())
    .map(({ parentPath, name }) => join(parentPath, name));
}
