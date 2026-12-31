import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

const stagedJson = z.object({
  packages: z.array(z.object({ name: z.string(), version: z.string(), integrity: z.string() })),
});

const lockJson = z.object({
  packages: z
    .object({
      // npm leaves the root entry out when no user package is left
      '': z.object({ dependencies: z.record(z.string(), z.string()).optional() }).optional(),
    })
    // every other key is a `node_modules/…` path
    .catchall(z.object({ version: z.string().optional(), integrity: z.string().optional() })),
});

/** Whether a staged generation may become `current`, or why not (04 §9.2). */
export type GenerationCheck =
  { readonly ok: true } | { readonly ok: false; readonly reason: string };

async function readJson(path: string): Promise<unknown> {
  return JSON.parse(await readFile(path, 'utf8'));
}

const refused = (reason: string): GenerationCheck => ({ ok: false, reason });

/** Checks the generation in `dir` against its `staged.json`. Only reads. */
export async function checkGeneration(dir: string): Promise<GenerationCheck> {
  try {
    const staged = stagedJson.parse(await readJson(join(dir, 'staged.json'))).packages;
    const lock = lockJson.parse(await readJson(join(dir, 'package-lock.json'))).packages;

    const names = staged.map(({ name }) => name).sort();
    const direct = Object.keys(lock['']?.dependencies ?? {}).sort();
    if (JSON.stringify(names) !== JSON.stringify(direct)) {
      return refused(
        `staged.json names [${names.join(', ')}], the lock depends on [${direct.join(', ')}]`,
      );
    }

    for (const { name, version, integrity } of staged) {
      const locked = lock[`node_modules/${name}`];
      if (locked?.version !== version || locked.integrity !== integrity) {
        return refused(`${name}: version or integrity differs from the lock`);
      }
    }
    return { ok: true };
  } catch (error) {
    return refused(String(error));
  }
}
