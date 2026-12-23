import type { CoreKit } from './core-kit.js';
import { createPluginRegistry } from './create-plugin-registry.js';
import { deviceKindDefinition } from './device-kind-definition.js';
import type { DeviceKit } from './device-kit.js';
import type { HostKits } from './host-kits.js';
import type { KindDefinition } from './kind-definition.js';
import { ownerKitOf } from './owner-kit-of.js';
import type { PluginRegistry } from './plugin-registry.js';
import { Values } from './values.js';

/** What `createKit` builds a kit from (04 §5.1a). */
export interface CreateKitOptions<K extends object = object> {
  /** Required for `driver` and `api`. */
  readonly hostKits?: HostKits;
  /** Left out: an empty registry. */
  readonly plugins?: PluginRegistry;
  /** Required for a kind `module-sdk` does not own. */
  readonly definition?: KindDefinition<unknown, K>;
}

/**
 * The kit the registry hands a factory of `kind`, for a plugin's own tests (04 §5.1a).
 *
 * @throws when a required option is missing
 */
export function createKit(
  kind: 'device',
  opts?: Pick<CreateKitOptions, 'hostKits' | 'plugins'>,
): CoreKit & DeviceKit;
export function createKit<K extends object = object>(
  kind: string,
  opts?: CreateKitOptions<K>,
): CoreKit & K;
export function createKit(kind: string, opts: CreateKitOptions = {}): CoreKit {
  const plugins = opts.plugins ?? emptyRegistry();
  const definition = kind === 'device' ? deviceKindDefinition : opts.definition;
  return { ...ownerKitOf(kind, plugins, definition, opts.hostKits), Values, plugins };
}

function emptyRegistry(): PluginRegistry {
  // nothing resolves in it, so no factory ever sees these namespaces
  return createPluginRegistry({ kinds: new Map(), plugins: new Map() }, { driver: {}, api: {} });
}
