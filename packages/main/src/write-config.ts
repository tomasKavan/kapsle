import type { PluginRegistry } from '@kapsle/module-sdk';

import type { Mapping } from './mapping.js';
import type { ConfigWriteDeps, PruneRevisionsInput } from './prune-revisions.js';
import type { Secrets } from './secrets.js';

/** One new state of the dynamic file. */
export interface WriteConfigInput extends PruneRevisionsInput {
  /** The whole file: `revision`, `drivers:` and `apis:`, refs in place of secrets. */
  readonly content: Mapping;
  /** The new ones only, added to those already stored. */
  readonly secrets: Secrets;
  /** Tells what the revision copy shows as `hidden` (03 §4). */
  readonly registry: PluginRegistry;
}

/** `secrets-unreadable`: there are secrets to add and the file does not parse; nothing is written. */
export type WriteConfig =
  { readonly ok: true } | { readonly ok: false; readonly kind: 'secrets-unreadable' };

/**
 * Writes the files in the order of 03 §5.2: the new secrets, the dynamic file, the revision copy,
 * then `pruneRevisions`.
 */
export function writeConfig(
  input: WriteConfigInput,
  deps: ConfigWriteDeps = {},
): Promise<WriteConfig> {
  return Promise.reject(
    new Error(`NotImplemented: writeConfig ${input.stateDir}, ${Object.keys(deps).join()}`),
  );
}
