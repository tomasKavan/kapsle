import type { InstanceKey, Issue, PluginRegistry } from '@kapsle/module-sdk';

import type { Mapping } from './mapping.js';

/** One entry of a candidate, as it was sent back. */
export interface RestoreHiddenInput {
  readonly key: InstanceKey;
  readonly entry: Mapping;
  /** The entry of `key` in the dynamic file now; left out for a new one. */
  readonly current?: Mapping;
  readonly registry: PluginRegistry;
}

/** The entry to check and write. */
export interface RestoredEntry {
  readonly entry: Mapping;
  /** `sensitive-missing` for each `hidden` with no value; paths start at `[section, id]`. */
  readonly issues: readonly Issue[];
}

/**
 * Puts what `current` has in place of each `{ $secret: hidden }`, before the check (03 §4). The
 * place, the `type` and, in a nested config, the `use` must be the same.
 */
export function restoreHidden(input: RestoreHiddenInput): Promise<RestoredEntry> {
  throw new Error(`NotImplemented: restoreHidden ${input.key}`);
}
