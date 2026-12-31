import { writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import type { DeclaredPackages } from './built-from-packages.js';
import { readDirectPackages } from './direct-packages.js';

/**
 * Writes the `staged.json` of the generation in `dir`, which `main` checks at the start (04 §9.2).
 * Only `sync` gives `declared`, whose specs are then kept (04 §9.5).
 */
export async function writeStagedJson(dir: string, declared?: DeclaredPackages): Promise<void> {
  const packages = (await readDirectPackages(dir)).map(({ name, version, integrity }) => ({
    name,
    version,
    integrity,
    // no key in the JSON when `undefined`
    spec: declared?.[name],
  }));
  await writeFile(join(dir, 'staged.json'), `${JSON.stringify({ packages }, null, 2)}\n`);
}
