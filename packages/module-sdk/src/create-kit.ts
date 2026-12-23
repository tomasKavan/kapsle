import type { CoreKit } from './core-kit.js';
import type { DeviceKit } from './device-kit.js';
import type { HostKits } from './host-kits.js';
import type { KindDefinition } from './kind-definition.js';
import type { PluginRegistry } from './plugin-registry.js';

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
export function createKit(): CoreKit {
  throw new Error('NotImplemented');
}
