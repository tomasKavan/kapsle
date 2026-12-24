import type {
  DriverId,
  Issue,
  Logger,
  ModuleDescriptor,
  PluginRegistry,
  Value,
} from '@kapsle/module-sdk';

import type { EntrySource, MergedConfig } from './merge-config.js';
import type { Placement } from './placement.js';

/** An entry whose module accepts its body (02 §7 step 4). */
export interface CheckedInstance {
  readonly type: string;
  readonly run: Placement;
  readonly source: EntrySource;
  readonly module: ModuleDescriptor<unknown>;
  /** As written: what crosses to the instance (02 §6). */
  readonly body: Readonly<Record<string, Value>>;
  /** `body` decoded by `module.config`. */
  readonly config: unknown;
  /** An api's `drivers:` as written, `'*'` not expanded; empty for a driver. */
  readonly drivers: readonly string[];
  /** The module's `declaredLinks` and those of its nested plugins (04 §8). */
  readonly declaredLinks: readonly DriverId[];
  /** The module's `declaredResources` and those of its nested plugins (02 §9). */
  readonly resources: readonly string[];
}

/** What step 4 works on. */
export interface CheckInstancesInput {
  readonly config: Extract<MergedConfig, { ok: true }>;
  /** Resolves `type` as kind `driver` or `api`, and every `Values.plugin`. */
  readonly registry: PluginRegistry;
  /** Gets the resource warnings. */
  readonly log: Logger;
}

/** `issues` are those of `config` and of this step. */
export type InstanceCheck =
  | {
      readonly ok: true;
      /** Only the entries without an issue, as in `apis`. */
      readonly drivers: Readonly<Record<string, CheckedInstance>>;
      readonly apis: Readonly<Record<string, CheckedInstance>>;
      /** Those of `config`, and the dynamic drivers left out here. */
      readonly leftOutDrivers: readonly string[];
      readonly issues: readonly Issue[];
    }
  /** A static or built-in entry has an issue: fatal (02 §7). */
  | { readonly ok: false; readonly issues: readonly Issue[] };

/**
 * Resolves the `type` of every instance, then checks and decodes its body and runs `rules`,
 * nested `Values.plugin` included (02 §7 step 4, 04 §8). A dynamic entry with an issue is left out.
 *
 * Two instances declaring one resource log one `warn` with the fields `resource` and `instances`,
 * the ids (02 §9).
 *
 * Paths start at `['drivers' | 'apis', id]`; those of a nested plugin continue the ref's:
 * `[…ref, 'config', …]`. Codes are those of 06 §5, the module's own `rules`, and:
 * - `rule` `unknown-type`: no such plugin, path `[section, id, 'type']`; nested, `[…ref, 'use']`
 * - `rule` `load-failed`: the plugin cannot be used, the same paths
 */
export function checkInstances(input: CheckInstancesInput): Promise<InstanceCheck> {
  throw new Error('NotImplemented', { cause: input });
}
