import type { KapsleClient } from '@kapsle/client';
import type { DataScope } from '@kapsle/ui-sdk';

/** Whose data it is (34-02-03 §10). `instance` only for a `multi` app. */
export type DataOwner =
  | { readonly kind: 'app'; readonly appId: string; readonly instance?: string }
  | { readonly kind: 'driver'; readonly pluginId: string; readonly driverId: string }
  /** An `inspector-config` or an `inspector-extension`. */
  | { readonly kind: 'plugin'; readonly pluginId: string };

/**
 * The data of one module in `$ext.inspector.<scope>` (34 §5). A refusal rejects with the
 * `ClientError` of the server.
 */
export function createDataScope(
  client: Pick<KapsleClient, 'get' | 'set'>,
  scope: 'user' | 'shared',
  owner: DataOwner,
): DataScope {
  throw new Error(`NotImplemented: ${scope} data of a ${owner.kind} over ${typeof client}`);
}
