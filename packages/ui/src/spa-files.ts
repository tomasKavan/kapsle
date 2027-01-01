import { readFile } from 'node:fs/promises';
import { join, relative } from 'node:path';

import { z } from 'zod';

import type { SpaBuild } from './build/spa-build.js';
import { filesBelow } from './files-below.js';

const spaBuild: z.ZodType<SpaBuild> = z.object({
  importMapHash: z.string().regex(/^sha256-[A-Za-z0-9+/]+=*$/),
});

/** The built SPA. */
export interface SpaFiles {
  /** The page, `index.html`. */
  readonly page: string;
  /** URL path → the file, without the page. Each has a hash in its name. */
  readonly assets: ReadonlyMap<string, string>;
  /** The content security policy of every `/ui/*` answer (34-02-03 §7). */
  readonly policy: string;
}

/**
 * Finds what the build of the SPA wrote.
 *
 * @param root the directory of `@kapsle/ui`
 * @throws Error when the SPA is not built
 */
export async function findSpaFiles(root: string): Promise<SpaFiles> {
  const dir = join(root, 'dist', 'spa');
  const page = join(dir, 'index.html');
  const build = await readFile(join(root, 'dist', 'spa-build.json'), 'utf8');
  const { importMapHash } = spaBuild.parse(JSON.parse(build));
  const assets = (await filesBelow(dir)).filter((file) => file !== page);
  return {
    page,
    assets: new Map(assets.map((file) => [`/ui/${relative(dir, file)}`, file])),
    policy: [
      `default-src 'self'`,
      `script-src 'self' '${importMapHash}'`,
      `style-src 'self' 'unsafe-inline'`,
      `object-src 'none'`,
      `frame-ancestors 'none'`,
    ].join('; '),
  };
}
