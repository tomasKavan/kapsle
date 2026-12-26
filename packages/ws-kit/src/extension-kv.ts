import type { KvClient } from '@kapsle/module-sdk';

/** The part of the api's kv namespace under `ext.<id>.`, as the extension `id` sees it (33 §7). */
export function extensionKv(kv: KvClient, id: string): KvClient {
  const prefix = `ext.${id}.`;
  const own = (key: string): string => prefix + key;
  return {
    get: (key) => kv.get(own(key)),
    has: (key) => kv.has(own(key)),
    set: (key, value, options) => kv.set(own(key), value, options),
    delete: (key) => kv.delete(own(key)),
    list: async () =>
      (await kv.list()).flatMap((key) =>
        key.startsWith(prefix) ? [key.slice(prefix.length)] : [],
      ),
    batch: (ops) => kv.batch(ops.map((op) => ({ ...op, key: own(op.key) }))),
  };
}
