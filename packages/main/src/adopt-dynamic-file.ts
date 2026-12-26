import type { PluginRegistry, Value } from '@kapsle/module-sdk';

import type { PruneRevisionsInput } from './prune-revisions.js';

/** The dynamic file as a start or a reload read it. */
export interface AdoptDynamicFileInput extends PruneRevisionsInput {
  readonly content: Value;
  readonly registry: PluginRegistry;
}

/** `content` is what the file holds now. `secrets-unreadable` is that of `writeConfig`. */
export type AdoptDynamicFile =
  | { readonly ok: true; readonly content: Value }
  | { readonly ok: false; readonly kind: 'secrets-unreadable' };

/**
 * Compares the dynamic file with the newest revision copy (03 §5.1). A hand edit gets a new
 * revision above that copy and is written back, its plain `sensitive` values moved to the secrets
 * file. A missing copy of the current revision is written, with no new revision (03 §5.2).
 */
export function adoptDynamicFile(input: AdoptDynamicFileInput): Promise<AdoptDynamicFile> {
  return Promise.reject(new Error(`NotImplemented: adoptDynamicFile ${input.stateDir}`));
}
