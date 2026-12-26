import type { InstanceKey, PluginRegistry } from '@kapsle/module-sdk';

import type { Mapping } from './mapping.js';
import type { Secrets } from './secrets.js';

/** One entry that is about to be written to the dynamic file. */
export interface StoreSecretsInput {
  readonly key: InstanceKey;
  /** Head and body, as a changeset sends it or the file has it. */
  readonly entry: Mapping;
  readonly registry: PluginRegistry;
}

/** What goes to the two files. */
export interface StoredEntry {
  /** `entry` with a ref in place of every plain `sensitive` value. */
  readonly entry: Mapping;
  /** The new ones only, each owned by `key`. */
  readonly secrets: Secrets;
}

/**
 * Moves every plain `sensitive` value of an entry, nested plugins included, under a new random ref
 * (03 §4, §5.1). A ref, and a member no schema describes, stay as they are. Nothing is checked.
 */
export function storeSecrets(input: StoreSecretsInput): Promise<StoredEntry> {
  throw new Error(`NotImplemented: storeSecrets ${input.key}`);
}
