import { isDeepStrictEqual } from 'node:util';
import type { InstanceKey, PluginRegistry, Value } from '@kapsle/module-sdk';

import { mapEntry } from './map-entry.js';
import { isMapping, type Mapping } from './mapping.js';
import { isSecretRef } from './secret-ref.js';

export const HIDDEN: Value = Object.freeze({ $secret: 'hidden' });

/** What to show of the value of a `sensitive` member that is no ref. */
export type ShowPlain = (value: Value) => Value;

/**
 * The content of a dynamic file with `hidden` for every value no schema describes (03 §4). An entry
 * equal to the one in `newest`, the newest revision copy, stays as it is.
 */
export async function revisionView(
  content: Mapping,
  newest: Value | undefined,
  registry: PluginRegistry,
  plain: ShowPlain,
): Promise<Mapping> {
  const view = async (key: InstanceKey, entry: Value, before: Value | undefined) => {
    if (isDeepStrictEqual(entry, before)) return entry;
    if (!isMapping(entry)) return HIDDEN;
    return mapEntry(key, entry, registry, {
      secret: (value) => (isSecretRef(value) ? value : plain(value)),
      undescribed: () => HIDDEN,
    });
  };

  const members: [string, Value][] = [];
  for (const [name, member] of Object.entries(content)) {
    if (name === 'revision') {
      members.push([name, member]);
    } else if ((name === 'drivers' || name === 'apis') && isMapping(member)) {
      const copied = isMapping(newest) ? newest[name] : undefined;
      const entries: [string, Value][] = [];
      for (const [id, entry] of Object.entries(member)) {
        const before = isMapping(copied) && Object.hasOwn(copied, id) ? copied[id] : undefined;
        entries.push([id, await view(`${name}.${id}`, entry, before)]);
      }
      members.push([name, Object.fromEntries(entries)]);
    } else {
      members.push([name, HIDDEN]);
    }
  }
  return Object.fromEntries(members);
}
