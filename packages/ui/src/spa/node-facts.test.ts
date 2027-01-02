import { ClientError, type Value } from '@kapsle/client';
import { FakeKapsleClient } from '@kapsle/client/testing';
import { describe, expect, it } from 'vitest';
import { shallowRef } from 'vue';

import { flush } from '../testing/spa-fixtures.js';
import { createFollowedNode, type FollowedNode } from './node-facts.js';

const INFO = {
  hostname: 'plc-hall',
  machineId: '0123456789abcdef',
  kapsleVersion: '1.0.0',
  osVersion: 'Debian GNU/Linux 12 (bookworm)',
  packages: [],
  bootTime: '2026-12-20T10:00:00.000Z',
};
const HARDWARE = { model: 'Patron M207', family: 'Patron', serialNumber: '42' };

interface World {
  readonly client: FakeKapsleClient;
  readonly node: FollowedNode;
  /** The drivers of type `system` from now on. */
  link(...drivers: readonly string[]): void;
}

/** A node whose drivers of type `system` are `drivers`; each address in `infos` answers a GET. */
async function follow(
  drivers: readonly string[],
  infos: Readonly<Record<string, Value | ClientError>>,
): Promise<World> {
  const client = new FakeKapsleClient();
  for (const [address, info] of Object.entries(infos)) client.answer(address, 'get', info);
  const linked = shallowRef(drivers);
  const node = createFollowedNode(client, {
    driversOf: (type) => (type === 'system' ? linked.value : ['ext1']),
  });
  await flush();
  return {
    client,
    node,
    link: (...next) => {
      linked.value = next;
    },
  };
}

describe('createFollowedNode', () => {
  it.each(['sys', 'plc'])(
    '[34-02-01 §4.4] name and model are from `info` of the driver of type `system`: %s',
    async (driver) => {
      const { client, node } = await follow([driver], {
        [`${driver}:info`]: { ...INFO, hardware: HARDWARE },
      });

      expect(node.facts.value).toEqual({ name: 'plc-hall', model: 'Patron M207' });
      // it has no subscription
      expect(client.subscriptions).toEqual([]);
    },
  );

  it('[17 §3] without `hardware` it has the name alone', async () => {
    const { node } = await follow(['sys'], { 'sys:info': INFO });

    expect(node.facts.value).toEqual({ name: 'plc-hall' });
  });

  it('[34-04-01 §2] without a `system` driver there is only the live dot', async () => {
    const { client, node } = await follow([], { 'ext1:info': INFO });

    expect(node.facts.value).toEqual({});
    expect(node.isLive.value).toBe(true);
    expect(client.requests).toEqual([]);
  });

  it('[34-04-01 §2] when its GET fails there is only the live dot', async () => {
    const { node } = await follow(['sys'], {
      'sys:info': new ClientError({ kind: 'unreachable', detail: '' }),
    });

    expect(node.facts.value).toEqual({});
    expect(node.isLive.value).toBe(true);
  });

  it('[34-04-01 §2] a `system` driver that links later fills it, and one that goes empties it', async () => {
    const world = await follow([], { 'sys:info': INFO });
    const { facts } = world.node;

    world.link('sys');
    await flush();
    expect(facts.value).toEqual({ name: 'plc-hall' });

    world.link();
    await flush();
    expect(facts.value).toEqual({});
  });

  it('[34-02-01 §4.4] the dot is live only while the connection is open', async () => {
    const { client, node } = await follow([], {});
    expect(node.isLive.value).toBe(true);

    client.drop();
    expect(node.isLive.value).toBe(false);

    client.restore();
    expect(node.isLive.value).toBe(true);

    client.close();
    expect(node.isLive.value).toBe(false);
  });

  it('[34-02-01 §4.4] before the first server hello it is not live', () => {
    const { isLive } = createFollowedNode(
      {
        state: 'connecting',
        onState: () => () => undefined,
        get: () => Promise.reject(new Error('there is no session')),
      },
      { driversOf: () => [] },
    );

    expect(isLive.value).toBe(false);
  });
});
