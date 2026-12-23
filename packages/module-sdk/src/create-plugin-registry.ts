import type { HostKits } from './host-kits.js';
import type { Manifest } from './manifest.js';
import type { PluginRegistry } from './plugin-registry.js';

/**
 * The registry of one process (04 §6.2). Imports nothing until a plugin is resolved.
 *
 * @param manifest the result of assembly
 * @param hostKits the kit namespaces of the `driver` and `api` kinds
 */
export function createPluginRegistry(manifest: Manifest, hostKits: HostKits): PluginRegistry {
  throw new Error(
    `NotImplemented: createPluginRegistry of ${String(manifest.kinds.size)} kinds and ${Object.keys(hostKits).join(', ')}`,
  );
}
