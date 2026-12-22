import type { Configurable } from './configurable.js';
import type { InstanceContext } from './instance-context.js';
import type { ModuleInstance } from './module-instance.js';

/**
 * What a `driver` or `api` plugin is (02 §6). Pure data and pure functions, so `main` can load
 * it without spawning anything.
 */
export interface ModuleDescriptor<Config> extends Configurable<Config> {
  /** `true`: a reload leaves the instance as it is (02 §7.1). */
  isConfigEqual(prev: Config, next: Config): boolean;
  createInstance(ctx: InstanceContext): ModuleInstance<Config>;
}

/** The check `main` runs on a `driver` or `api` plugin; duck-typed, not `instanceof` (02 §6). */
export function isModuleDescriptor(x: unknown): x is ModuleDescriptor<unknown> {
  const config = memberOf(x, 'config');
  return (
    typeof x === 'object' &&
    x !== null &&
    memberOf(memberOf(x, 'meta'), 'label') !== undefined &&
    typeof memberOf(memberOf(config, 'codec'), 'decode') === 'function' &&
    typeof memberOf(config, 'schema') === 'object' &&
    typeof memberOf(x, 'isConfigEqual') === 'function' &&
    typeof memberOf(x, 'createInstance') === 'function'
  );
}

/** `value?.[key]` of something not yet typed; a primitive has no members here. */
function memberOf(value: unknown, key: string): unknown {
  if ((typeof value !== 'object' && typeof value !== 'function') || value === null)
    return undefined;
  return Reflect.get(value, key);
}
