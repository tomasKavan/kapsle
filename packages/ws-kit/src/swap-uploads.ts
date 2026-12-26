import type { Value } from '@kapsle/client';

import type { SessionUploads } from './create-uploads.js';
import { isMembers } from './members-of-value.js';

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
    const entries = Object.entries(item);
    const ref = item['$upload'];
    if (entries.length === 1 && typeof ref === 'string') {
      const bytes = read.get(ref) ?? uploads.read(ref)?.toString('base64');
      if (bytes !== undefined) read.set(ref, bytes);
      return bytes;
    }
    const members: [string, Value][] = [];
    for (const [key, entry] of entries) {
      const next = swap(entry);
      if (next === undefined) return undefined;
      members.push([key, next]);
    }
    return Object.fromEntries(members);
  };
  return swap(value);
}
