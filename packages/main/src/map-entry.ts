import type { InstanceKey, PluginRegistry } from '@kapsle/module-sdk';

import { loadPlugin } from './check-plugin.js';
import { splitEntry } from './check-skeleton.js';
import { mapDescribed, mapUndescribed, type DescribedVisitor } from './map-described.js';
import { isMapping, type Mapping } from './mapping.js';
import { isSecretRef } from './secret-ref.js';
import { splitKey } from './split-key.js';

/**
 * `mapDescribed` over the body of an entry, by the schema of its `type`; the head stays. Without
 * such a plugin, or one that cannot be used, every body member is undescribed (03 §4).
 */
export async function mapEntry(
  key: InstanceKey,
  entry: Mapping,
  registry: PluginRegistry,
  visitor: DescribedVisitor,
): Promise<Mapping> {
  const path = splitKey(key);
  const [section] = path;
  const { body } = splitEntry(section, entry);
  const { type } = entry;
  const kind = section === 'apis' ? 'api' : 'driver';
  const loaded =
    typeof type === 'string' ? await loadPlugin(registry, kind, type, path) : undefined;
  if (loaded?.ok === true) {
    const { schema } = loaded.plugin.config;
    const mapped = await mapDescribed(schema, body, path, registry, visitor);
    if (isMapping(mapped) && !isSecretRef(mapped)) return { ...entry, ...mapped };
  }
  const hidden = Object.entries(body).map(
    ([name, member]) => [name, mapUndescribed(member, visitor)] as const,
  );
  return { ...entry, ...Object.fromEntries(hidden) };
}
