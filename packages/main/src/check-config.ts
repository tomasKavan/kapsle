import type { Issue, Logger } from '@kapsle/module-sdk';

import type { AssemblePluginsInput } from './assemble-plugins.js';
import type { ConfigFiles } from './read-config.js';

/** What `config check` works on. */
export interface CheckConfigInput extends AssemblePluginsInput {
  readonly files: ConfigFiles;
  /** Gets the resource warnings (02 §9). */
  readonly log: Logger;
}

/**
 * Runs 02 §7 steps 1–5 read-only and returns their issues, of both files; empty when the config
 * passes. Plugins come from `next` when it is staged and would be accepted, else from `current`
 * (basics/01 §3.4). Nothing is promoted, written or spawned.
 *
 * Rejects when a built-in package has a problem (04 §7).
 */
export function checkConfig(input: CheckConfigInput): Promise<readonly Issue[]> {
  throw new Error('NotImplemented', { cause: input });
}
