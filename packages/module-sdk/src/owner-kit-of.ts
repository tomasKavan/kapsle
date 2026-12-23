import type { HostKits } from './host-kits.js';
import type { KindDefinition } from './kind-definition.js';
import type { PluginRegistry } from './plugin-registry.js';

/**
 * The owner kit of `kind` (04 §5.1a): of `driver` and `api` the namespaces the host passes in,
 * of any other kind what its definition builds.
 *
 * @throws when the one of `hostKits` and `definition` that `kind` needs is missing
 */
export function ownerKitOf(
  kind: string,
  plugins: PluginRegistry,
  definition: Pick<KindDefinition<unknown>, 'kit'> | undefined,
  hostKits: HostKits | undefined,
): object {
  if (kind === 'driver' || kind === 'api') {
    if (hostKits === undefined) throw new Error(`the kind \`${kind}\` needs \`hostKits\``);
    return hostKits[kind];
  }
  if (definition === undefined) throw new Error(`the kind \`${kind}\` needs \`definition\``);
  return definition.kit?.(plugins) ?? {};
}
