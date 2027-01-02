import type { Issue } from '@kapsle/client';

import type { DriverId } from './driver-id.js';
import type { PluginMeta } from './plugin-meta.js';
import type { ValueType } from './value-type.js';

/** A driver, an api and every nestable kind (04 §5.1). */
export interface Configurable<C> {
  readonly meta: PluginMeta;
  readonly config: ValueType<C>;
  /**
   * Checks a schema cannot express; the issues have code `rule` (06 §5). `nested` has every plugin
   * `config` names, not the ones nested deeper (04 §8).
   */
  rules?(config: C, nested: readonly NestedPlugin[]): readonly Issue[];
  /** The drivers this config needs a link to; absent means none (05 §9). */
  declaredLinks?(config: C): { readonly drivers: readonly DriverId[] };
  /**
   * What this config takes for itself, such as `serial:/dev/ttyUSB0`; absent means none. `main`
   * only warns when two instances declare one string (02 §9).
   */
  declaredResources?(config: C): readonly string[];
}

/** One `Values.plugin` of a config, resolved (04 §8). */
export interface NestedPlugin {
  /** Of the ref, from the start of the config: `['extensions', 0]`. */
  readonly path: Issue['path'];
  readonly use: string;
  /** What its factory returned. The owner of the kind knows the full type. */
  readonly plugin: Configurable<unknown>;
}
