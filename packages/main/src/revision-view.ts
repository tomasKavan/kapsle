import { isDeepStrictEqual } from 'node:util';
import type { InstanceKey, PluginRegistry, Value } from '@kapsle/module-sdk';

import { isMapping, type Mapping } from './mapping.js';
import { HIDDEN, showEntry, type ShowPlain } from './show-entry.js';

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
    if (!isMapping(entry)) return isDeepStrictEqual(entry, before) ? entry : HIDDEN;
    const revisionEntry = isMapping(before) ? { revisionEntry: before } : {};
    return showEntry({ key, source: 'dynamic', entry, ...revisionEntry, registry, plain });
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
