import type { PluginRegistry, Logger } from '@kapsle/module-sdk';

import type { LastRead } from './daemon-reload.js';
import type { PruneRevisionsInput } from './prune-revisions.js';

/** What an apply reads the dynamic file again with. */
export interface ReadHandEditInput extends PruneRevisionsInput {
  /** The files as `main` last read or wrote them. */
  readonly last: LastRead;
  /** Tells which members are `sensitive`. */
  readonly registry: PluginRegistry;
  readonly log: Logger;
}

/** `read` is the files with the edit taken in. */
export type HandEdit =
  { readonly found: false } | { readonly found: true; readonly read: LastRead };

/**
 * Reads the dynamic file again and takes in an edit that no reload has read: its own revision and
 * copy, plain `sensitive` values moved to the secrets file (03 §5.1). Nothing is reloaded.
 */
export function readHandEdit(input: ReadHandEditInput): Promise<HandEdit> {
  return Promise.reject(new Error(`NotImplemented: readHandEdit in ${input.stateDir}`));
}
