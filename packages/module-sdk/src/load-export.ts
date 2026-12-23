import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

import type { ManifestEntry } from './manifest.js';
import { memberOf } from './member-of.js';

/** Imports the module of a manifest entry and returns the export it names (04 §3). */
export async function loadExport(entry: ManifestEntry): Promise<unknown> {
  const url = pathToFileURL(join(entry.root, entry.path)).href;
  const mod: unknown = await import(url);
  return memberOf(mod, entry.export ?? 'default');
}
