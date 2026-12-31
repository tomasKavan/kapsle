import { cp, mkdir, readdir, rename, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import { moveNext, readPointer } from './generation-pointer.js';
import { syncTree } from './sync-tree.js';

/** A generation in the making. */
export interface Building {
  /** `.building-NNNN`: a copy of `next`, else of `current`, else an empty npm project. */
  readonly dir: string;
  /** Renames it to `gen-NNNN` and points `next` at it. */
  readonly stage: () => Promise<void>;
}

/**
 * Lets `use` build the next generation (04 §9.2), and deletes what it did not stage. Only for the
 * holder of the lock.
 *
 * @param from - `empty`: an empty npm project, also when there is a generation to copy (04 §9.5)
 */
export async function withBuilding<T>(
  pluginsDir: string,
  use: (building: Building) => Promise<T>,
  from: 'staged' | 'empty' = 'staged',
): Promise<T> {
  const number = await freeNumber(pluginsDir);
  const dir = join(pluginsDir, `.building-${number}`);
  try {
    await (from === 'empty' ? createProject(dir) : fill(pluginsDir, dir));
    return await use({
      dir,
      stage: async () => {
        const generation = join(pluginsDir, `gen-${number}`);
        await syncTree(dir);
        await rename(dir, generation);
        await moveNext(pluginsDir, generation);
      },
    });
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** One more than any generation, also one that a power cut left half built. */
async function freeNumber(pluginsDir: string): Promise<string> {
  const taken = (await readdir(pluginsDir)).map((name) =>
    Number(/^(?:gen-|\.building-)(\d+)$/.exec(name)?.[1] ?? 0),
  );
  return String(Math.max(0, ...taken) + 1).padStart(4, '0');
}

async function fill(pluginsDir: string, dir: string): Promise<void> {
  const base =
    (await readPointer(pluginsDir, 'next')) ?? (await readPointer(pluginsDir, 'current'));
  if (base === undefined) {
    await createProject(dir);
    return;
  }
  // `verbatimSymlinks`: else the links in `node_modules/.bin` would point into `base`
  await cp(base, dir, { recursive: true, verbatimSymlinks: true });
}

async function createProject(dir: string): Promise<void> {
  await mkdir(dir);
  // without one, npm looks for a project in the directories above
  await writeFile(join(dir, 'package.json'), '{}\n');
}
