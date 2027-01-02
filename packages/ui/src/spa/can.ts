import type { KapsleClient } from '@kapsle/client';
import type { InspectorHost } from '@kapsle/ui-sdk';

/**
 * What the introspection of the relayed drivers tells about access (34-02-03 §5). It follows
 * `$links` and the `$introspect` of each driver in it.
 */
export interface Access {
  /** Reactive: a render or a `computed` that calls it runs again when the answer may differ. */
  readonly can: InspectorHost['can'];
  stop(): void;
}

export function createAccess(client: KapsleClient): Access {
  throw new Error(`NotImplemented: createAccess over a client that is ${client.state}`);
}
