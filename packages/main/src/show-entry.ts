import type { InstanceKey, PluginRegistry } from '@kapsle/module-sdk';

import type { Mapping } from './mapping.js';

/** One entry of a config file that is about to be shown. */
export interface ShowEntryInput {
  readonly key: InstanceKey;
  /** The file the entry is in. */
  readonly source: 'static' | 'dynamic';
  /** Head and body, as in the file. */
  readonly entry: Mapping;
  /** The same entry in the newest revision copy, if that has it. */
  readonly revisionEntry?: Mapping;
  readonly registry: PluginRegistry;
}

/**
 * The entry as the `config` reading and a revision copy hold it (03 §4): no defaults filled in,
 * sensitive values as refs, `{ $secret: static }` in a static entry, and in a dynamic one
 * `{ $secret: hidden }` for what no schema describes.
 */
export function showEntry(input: ShowEntryInput): Promise<Mapping> {
  throw new Error(`NotImplemented: showEntry ${input.key}`);
}
