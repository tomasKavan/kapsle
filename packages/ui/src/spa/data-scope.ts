import type { KapsleClient } from '@kapsle/client';
import type { DataScope } from '@kapsle/ui-sdk';

/** Whose data it is (34-02-03 §10). `instance` only for a `multi` app. */
export type DataOwner =
  | { readonly kind: 'app'; readonly appId: string; readonly instance?: string }
  | { readonly kind: 'driver'; readonly pluginId: string; readonly driverId: string }
  /** An `inspector-config` or an `inspector-extension`. */
  | { readonly kind: 'plugin'; readonly pluginId: string };

/** Ends with a dot, so `roof` has no key of `roof2`. */
function prefixOf(owner: DataOwner): string {
  switch (owner.kind) {
    case 'app':
      return owner.instance === undefined
        ? `app.${owner.appId}.`
        : `app.${owner.appId}.${owner.instance}.`;
    case 'driver':
      return `driver.${owner.pluginId}.${owner.driverId}.`;
    case 'plugin':
      return `plugin.${owner.pluginId}.`;
  }
}

/**
 * The data of one module in `$ext.inspector.<scope>` (34 §5). A refusal rejects with the
 * `ClientError` of the server.
 */
export function createDataScope(
  client: Pick<KapsleClient, 'get' | 'set'>,
  scope: 'user' | 'shared',
  owner: DataOwner,
): DataScope {
  const all = `$ext.inspector.${scope}`;
  const prefix = prefixOf(owner);
  const addressOf = (key: string): string => `${all}.${prefix}${key}`;
  return {
    get: async (key) => (await client.get(addressOf(key))) ?? undefined,
    set: async (key, value) => {
      await client.set(addressOf(key), value);
    },
    remove: async (key) => {
      await client.set(addressOf(key), null);
    },
    list: async (own = '') => {
      const keys = await client.get(all);
      if (!Array.isArray(keys)) return [];
      return keys.flatMap((key: unknown) =>
        typeof key === 'string' && key.startsWith(prefix + own) ? [key.slice(prefix.length)] : [],
      );
    },
  };
}
