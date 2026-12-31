import { readlink, rename, rm, symlink } from 'node:fs/promises';
import { basename, join } from 'node:path';

import { syncPath } from './sync-tree.js';

/** The links of the user root (04 §9.2). */
export type GenerationPointer = 'current' | 'next' | 'previous';

/** The directory of the generation `pointer` targets; `undefined` when there is no such link. */
export async function readPointer(
  pluginsDir: string,
  pointer: GenerationPointer,
): Promise<string | undefined> {
  try {
    return join(pluginsDir, basename(await readlink(join(pluginsDir, pointer))));
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return undefined;
    throw error;
  }
}

/** Points `next` at the generation in `dir`, in one step. */
export async function moveNext(pluginsDir: string, dir: string): Promise<void> {
  // a link cannot be overwritten in place, only renamed over
  const draft = join(pluginsDir, '.next');
  await rm(draft, { force: true });
  await symlink(basename(dir), draft);
  await rename(draft, join(pluginsDir, 'next'));
  await syncPath(pluginsDir);
}

/** Removes `next`, if it is there; its generation stays. */
export async function removeNext(pluginsDir: string): Promise<void> {
  await rm(join(pluginsDir, 'next'), { force: true });
  await syncPath(pluginsDir);
}
