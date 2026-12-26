import type { Value } from '@kapsle/client';

import type { SessionUploads } from './create-uploads.js';
import { isMembers } from './members-of-value.js';

/** The ref of a `{ "$upload": ref }`; `undefined` for any other object. */
function refOf(item: Readonly<Record<string, Value>>): string | undefined {
  const ref = item['$upload'];
  return Object.keys(item).length === 1 && typeof ref === 'string' ? ref : undefined;
}

/** How often `value` names each ref that {@link swapUploads} would replace. */
export function countUploads(value: Value): ReadonlyMap<string, number> {
  const uses = new Map<string, number>();
  const count = (item: Value): void => {
    if (Array.isArray(item)) {
      item.forEach(count);
      return;
    }
    if (!isMembers(item)) return;
    const ref = refOf(item);
    if (ref === undefined) Object.values(item).forEach(count);
    else uses.set(ref, (uses.get(ref) ?? 0) + 1);
  };
  count(value);
  return uses;
}

/**
 * `value` with every `{ "$upload": ref }` replaced by the uploaded bytes in their wire form
 * (33 §5, 06 §4); `undefined` when a ref has none.
 *
 * Reads the files at once: a request must be sent before the next frame of its session is handled,
 * or a `SUBSCRIBE` of its call progress would not find it.
 */
export function swapUploads(value: Value, uploads: SessionUploads): Value | undefined {
  const read = new Map<string, string>();
  const swap = (item: Value): Value | undefined => {
    if (Array.isArray(item)) {
      const items = item.map((entry: Value) => swap(entry));
      return items.every((entry) => entry !== undefined) ? items : undefined;
    }
    if (!isMembers(item)) return item;
    const ref = refOf(item);
    if (ref !== undefined) {
      const bytes = read.get(ref) ?? uploads.read(ref)?.toString('base64');
      if (bytes !== undefined) read.set(ref, bytes);
      return bytes;
    }
    const members: [string, Value][] = [];
    for (const [key, entry] of Object.entries(item)) {
      const next = swap(entry);
      if (next === undefined) return undefined;
      members.push([key, next]);
    }
    return Object.fromEntries(members);
  };
  return swap(value);
}
