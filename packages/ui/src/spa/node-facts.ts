import type { KapsleClient } from '@kapsle/client';
import type { ShallowRef } from 'vue';

import type { Access } from './can.js';

/** The node in the sidebar (34-02-01 §4.4). */
export interface NodeFacts {
  /** The host name. `undefined` without a readable driver of type `system`. */
  readonly name?: string;
  /** Left out when the driver does not know the hardware (17 §3). */
  readonly model?: string;
}

/** Follows the facts of the node and its connection. */
export interface FollowedNode {
  readonly facts: Readonly<ShallowRef<NodeFacts>>;
  /** Whether the connection is open. Without it the controls of a page are disabled (34 §3). */
  readonly isLive: Readonly<ShallowRef<boolean>>;
  stop(): void;
}

/**
 * Reads `<system>:info` of the relayed driver whose type is `system`, whatever its id, also of one
 * that links later. It has no subscription (17 §3).
 */
export function createFollowedNode(
  client: Pick<KapsleClient, 'state' | 'onState' | 'get'>,
  access: Pick<Access, 'driversOf'>,
): FollowedNode {
  throw new Error(`NotImplemented: createFollowedNode ${client.state} ${typeof access}`);
}
