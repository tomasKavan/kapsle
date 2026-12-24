import type { Issue } from '@kapsle/client';

import type { DriverId } from './driver-id.js';
import type { PluginMeta } from './plugin-meta.js';
import type { ValueType } from './value-type.js';

/** A driver, an api and every nestable kind (04 §5.1). */
export interface Configurable<C> {
  readonly meta: PluginMeta;
  readonly config: ValueType<C>;
  /** Checks a schema cannot express; the issues have code `rule` (06 §5). */
  rules?(config: C): readonly Issue[];
  /** The drivers this config needs a link to; absent means none (05 §9). */
  declaredLinks?(config: C): { readonly drivers: readonly DriverId[] };
  /**
   * What this config takes for itself, such as `serial:/dev/ttyUSB0`; absent means none. `main`
   * only warns when two instances declare one string (02 §9).
   */
  declaredResources?(config: C): readonly string[];
}
