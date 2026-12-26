import { isDeepStrictEqual } from 'node:util';
import type { InstanceKey, PluginRegistry } from '@kapsle/module-sdk';

import { mapEntry } from './map-entry.js';
import type { Mapping } from './mapping.js';
import { isSecretRef } from './secret-ref.js';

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
export async function showEntry(input: ShowEntryInput): Promise<Mapping> {
  const { key, source, entry, revisionEntry, registry } = input;
  if (source === 'static') {
    const hide = () => ({ $secret: 'static' });
    return mapEntry(key, entry, registry, { secret: hide, undescribed: hide });
  }
  // `main` wrote the copy, so its secrets are refs already
  if (isDeepStrictEqual(entry, revisionEntry)) return entry;
  const hide = () => ({ $secret: 'hidden' });
  return mapEntry(key, entry, registry, {
    // a plain value not yet moved to the secrets file is never shown
    secret: (value) => (isSecretRef(value) ? value : hide()),
    undescribed: hide,
  });
}
