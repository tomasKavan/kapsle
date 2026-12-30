import { isDeepStrictEqual } from 'node:util';
import type { InstanceKey, PluginRegistry, Value } from '@kapsle/module-sdk';

import type { DescribedVisitor } from './map-described.js';
import { mapEntry } from './map-entry.js';
import type { Mapping } from './mapping.js';
import { isSecretRef } from './secret-ref.js';

/** Stands for a value of a dynamic file that is not shown. */
export const HIDDEN: Value = Object.freeze({ $secret: 'hidden' });

/** What to show of the value of a `sensitive` member that is no ref. */
export type ShowPlain = (value: Value) => Value;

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
  /** For a dynamic entry; `hidden` when left out. */
  readonly plain?: ShowPlain;
  /** Told of each plugin nested in the entry (04 §8). */
  readonly onPlugin?: NonNullable<DescribedVisitor['plugin']>;
}

/**
 * The entry as the `config` reading and a revision copy hold it (03 §4): no defaults filled in,
 * sensitive values as refs, `{ $secret: static }` in a static entry, and in a dynamic one
 * `{ $secret: hidden }` for what no schema describes.
 */
export async function showEntry(input: ShowEntryInput): Promise<Mapping> {
  const { key, source, entry, revisionEntry, registry, plain = () => HIDDEN, onPlugin } = input;
  const plugin = onPlugin === undefined ? {} : { plugin: onPlugin };
  if (source === 'static') {
    const hide = () => ({ $secret: 'static' });
    return mapEntry(key, entry, registry, { secret: hide, undescribed: hide, ...plugin });
  }
  // `main` wrote the copy, so what no schema describes holds no secret
  const written = isDeepStrictEqual(entry, revisionEntry);
  return mapEntry(key, entry, registry, {
    // a plain value not yet moved to the secrets file is never shown
    secret: (value) => (isSecretRef(value) ? value : plain(value)),
    undescribed: written ? (value) => value : () => HIDDEN,
    ...plugin,
  });
}
