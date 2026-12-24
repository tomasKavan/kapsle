import type { DriverId, Issue } from '@kapsle/module-sdk';

import type { CheckedInstance, InstanceCheck } from './check-instances.js';

/** An instance with its resolved links (05 §9). */
export interface LinkedInstance extends CheckedInstance {
  /** Each driver once, `'*'` expanded, `kv` added. */
  readonly links: readonly DriverId[];
}

/** The link topology. `issues` are those of the check and of this step. */
export type InstanceLinks =
  | {
      readonly ok: true;
      readonly drivers: Readonly<Record<string, LinkedInstance>>;
      readonly apis: Readonly<Record<string, LinkedInstance>>;
      /** The links of the `main` driver, which no file has. */
      readonly mainDriverLinks: readonly DriverId[];
      readonly issues: readonly Issue[];
    }
  /** A static entry has an issue: fatal (02 §7). */
  | { readonly ok: false; readonly issues: readonly Issue[] };

/**
 * Builds and validates the links of every instance (02 §5, §7 step 5, 05 §9): `'*'` is every
 * driver but `main`, every instance but `kv` links `kv`, and `main` is a valid target.
 *
 * A dynamic entry with an issue is left out. A link to a left-out driver is no issue for a dynamic
 * entry and one for a static entry. Path `[section, id]`, code `rule`:
 * - `unknown-link`: a driver that is neither `main` nor among the drivers
 * - `cycle`: each entry on it
 */
export function linkInstances(checked: Extract<InstanceCheck, { ok: true }>): InstanceLinks {
  throw new Error('NotImplemented', { cause: checked });
}
