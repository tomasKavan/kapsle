import { randomBytes } from 'node:crypto';
import type { InstanceKey, PluginRegistry } from '@kapsle/module-sdk';

import { mapEntry } from './map-entry.js';
import type { Mapping } from './mapping.js';
import type { Secret, Secrets } from './secrets.js';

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

/** A new random ref: hex, so never `static` or `hidden`. */
export const newSecretRef = (): string => randomBytes(10).toString('hex');

/**
 * Moves every plain `sensitive` value of an entry, nested plugins included, under a new random ref
 * (03 §4, §5.1). A ref, and a member no schema describes, stay as they are. Nothing is checked.
 */
export async function storeSecrets(input: StoreSecretsInput): Promise<StoredEntry> {
  const { key, registry } = input;
  const secrets: Record<string, Secret> = {};
  const entry = await mapEntry(key, input.entry, registry, {
    secret: (value) => {
      // anything else is left for the check to report
      if (typeof value !== 'string') return value;
      const ref = newSecretRef();
      secrets[ref] = { owner: key, value };
      return { $secret: ref };
    },
    undescribed: (value) => value,
  });
  return { entry, secrets };
}
