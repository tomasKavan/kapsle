import type { DriverId, PluginRegistry } from '@kapsle/module-sdk';

import type { LinkedInstance } from './link-instances.js';
import type { MainConfig } from './main-config.js';

/**
 * One instance in a plan: a driver and an api may share an id. `main.bootstrap` is
 * `apis.bootstrap`; no entry can take that id (03).
 */
export type InstanceKey = `${'drivers' | 'apis'}.${string}`;

/** A config that passed 02 §7 steps 2–5, as a reload compares it. */
export interface ReloadConfig {
  /** Only `bootstrap` moves an instance (02 §7.1). */
  readonly main: MainConfig;
  /** Without the left-out entries, as in `apis`. */
  readonly drivers: Readonly<Record<string, LinkedInstance>>;
  readonly apis: Readonly<Record<string, LinkedInstance>>;
}

/** The links of one instance that a reload closes and opens (05 §10). */
export interface LinkDiff {
  readonly removed: readonly DriverId[];
  readonly added: readonly DriverId[];
}

/** What a reload does with each instance; each is in one bucket only (02 §7.1). */
export interface ReloadPlan {
  /** Not in the new config. */
  readonly removed: readonly InstanceKey[];
  /** `run` or `type` changed, or in `failed`: stopped and spawned again. */
  readonly replaced: readonly InstanceKey[];
  /** `isConfigEqual` true and the same resolved links. */
  readonly unchanged: readonly InstanceKey[];
  /** `isConfigEqual` false. */
  readonly changed: readonly InstanceKey[];
  /** `isConfigEqual` true, resolved links changed. */
  readonly linksOnly: readonly InstanceKey[];
  /** Not in the old config. */
  readonly added: readonly InstanceKey[];
  /** The whole new list of each `added`, `replaced`, `changed` and `linksOnly` instance. */
  readonly links: Readonly<Record<InstanceKey, readonly DriverId[]>>;
  /** Of each `changed` and `linksOnly` instance. */
  readonly linkDiffs: Readonly<Record<InstanceKey, LinkDiff>>;
}

/**
 * Sorts every instance of both configs into the bucket a reload handles it by (02 §7.1, §10.5).
 * Pure: it calls no runner and modifies no input.
 *
 * `main.bootstrap` is there while `enabled` is not `off`. It is changed when its body or
 * `enabled` differs, and links `main` and `kv`.
 *
 * @param failed the instances whose runner is `failed`
 */
export function computeReloadPlan(
  oldConfig: ReloadConfig,
  newConfig: ReloadConfig,
  registry: PluginRegistry,
  failed: ReadonlySet<InstanceKey>,
): ReloadPlan {
  // the stub reads nothing; goes with the implementation
  // eslint-disable-next-line @typescript-eslint/no-meaningless-void-operator
  void [oldConfig, newConfig, registry, failed];
  throw new Error('NotImplemented: computeReloadPlan');
}
