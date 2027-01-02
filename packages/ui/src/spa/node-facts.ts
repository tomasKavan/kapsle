import type { KapsleClient } from '@kapsle/client';
import { shallowRef, watch, type ShallowRef } from 'vue';
import { z } from 'zod';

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

/** The part of `info` that is shown (17 §3). */
const systemInfo = z.object({
  hostname: z.string(),
  hardware: z.object({ model: z.string() }).optional(),
});

/**
 * Reads `<system>:info` of the relayed driver whose type is `system`, whatever its id, also of one
 * that links later. It has no subscription (17 §3).
 */
export function createFollowedNode(
  client: Pick<KapsleClient, 'state' | 'onState' | 'get'>,
  access: Pick<Access, 'driversOf'>,
): FollowedNode {
  const facts = shallowRef<NodeFacts>({});
  const isLive = shallowRef(client.state === 'open');
  /** Counts the reads, so the answer of an earlier one is known. */
  let current = 0;

  const factsOf = async (driver: string): Promise<NodeFacts> => {
    try {
      const { hostname, hardware } = systemInfo.parse(await client.get(`${driver}:info`));
      return { name: hostname, ...(hardware === undefined ? {} : { model: hardware.model }) };
    } catch {
      // refused, unreachable or of another shape: only the live dot is left (34-04-01 §2)
      return {};
    }
  };
  const read = async (driver: string | undefined): Promise<void> => {
    current += 1;
    const asked = current;
    if (driver === undefined || !isLive.value) return;
    const answer = await factsOf(driver);
    if (asked === current) facts.value = answer;
  };

  const systemDriver = (): string | undefined => access.driversOf('system')[0];
  const unwatch = watch(
    systemDriver,
    (driver) => {
      facts.value = {};
      void read(driver);
    },
    { immediate: true, flush: 'sync' },
  );
  // a lost connection keeps the facts; they are read again, because the node may have restarted
  const unfollow = client.onState((state) => {
    isLive.value = state === 'open';
    void read(systemDriver());
  });

  return {
    facts,
    isLive,
    stop: () => {
      current += 1;
      unwatch();
      unfollow();
    },
  };
}
