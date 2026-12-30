import type { InstanceKey, Value } from '@kapsle/module-sdk';

import { isMapping, type Mapping } from './mapping.js';

/**
 * `content` of a dynamic file or revision copy with what `each` returns for every entry that is a
 * mapping. All else stays.
 */
export async function mapEntries(
  content: Mapping,
  each: (key: InstanceKey, entry: Mapping) => Promise<Mapping>,
): Promise<Mapping> {
  const mapped: Record<string, Value> = { ...content };
  for (const section of ['drivers', 'apis'] as const) {
    const entries = content[section];
    if (!isMapping(entries)) continue;
    const all: [string, Value][] = [];
    for (const [id, entry] of Object.entries(entries)) {
      all.push([id, isMapping(entry) ? await each(`${section}.${id}`, entry) : entry]);
    }
    mapped[section] = Object.fromEntries(all);
  }
  return mapped;
}
