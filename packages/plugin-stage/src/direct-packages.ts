import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { z } from 'zod';

import { NpmError } from './npm-error.js';

const lockJson = z.object({
  packages: z
    .object({ '': z.object({ dependencies: z.record(z.string(), z.string()).optional() }) })
    // every other key is a `node_modules/…` path
    .catchall(z.object({ version: z.string().optional(), integrity: z.string().optional() })),
});

/** A direct dependency of a generation, as its `package-lock.json` records it. */
export interface DirectPackage {
  readonly name: string;
  readonly version: string;
  readonly integrity: string;
  /** What the generation depends on: a range, or `file:…`. */
  readonly saved: string;
}

/** The direct dependencies of the generation in `dir`; none while it has no lock. */
export async function readDirectPackages(dir: string): Promise<readonly DirectPackage[]> {
  const path = join(dir, 'package-lock.json');
  try {
    const { packages } = lockJson.parse(JSON.parse(await readFile(path, 'utf8')));
    return Object.entries(packages[''].dependencies ?? {}).flatMap(([name, saved]) => {
      const { version, integrity } = packages[`node_modules/${name}`] ?? {};
      return version === undefined || integrity === undefined
        ? []
        : [{ name, version, integrity, saved }];
    });
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') return [];
    throw new NpmError('npm-failed', `${path} is not readable: ${String(error)}`);
  }
}
