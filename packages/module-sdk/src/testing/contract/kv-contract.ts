import type { Value } from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import { address, tail } from '../../address.js';
import { driverId } from '../../driver-id.js';
import type { Response } from '../../envelope.js';
import { kvClient } from '../../kv-client.js';
import type { MessagingHandle } from '../../messaging-handle.js';

/** One store and a module linked to it. */
export interface KvHarness {
  /** The module's handle, with the store, empty, linked as the driver `kv`. */
  readonly messaging: MessagingHandle;
}

const kv = driverId('kv');

/**
 * What every kv-store promises (10 §12.1).
 *
 * @param make a new harness, with nothing stored, for each case
 */
export function kvContract(make: () => KvHarness | Promise<KvHarness>): void {
  /** A new store, its client, and the six methods as plain requests, to see the whole answer. */
  async function setup() {
    const { messaging } = await make();
    const ask = async (method: string, args?: Value): Promise<Response> =>
      messaging.call(address(kv, tail(method)), args);
    return { ask, client: kvClient(messaging) };
  }

  describe('[10 §12.1] kvContract', () => {
    it('[10 §12.1] get of a missing key is domain-error / key-not-found', async () => {
      const { ask } = await setup();

      await expect(ask('get', { key: 'nothing' })).resolves.toMatchObject({
        ok: false,
        error: { kind: 'domain-error', domainErrorKind: 'key-not-found' },
      });
    });

    it('[10 §12.1] has answers true or false, never an error', async () => {
      const { ask, client } = await setup();
      await client.set('a', 1);

      await expect(ask('has', { key: 'a' })).resolves.toMatchObject({ ok: true, body: true });
      await expect(ask('has', { key: 'b' })).resolves.toMatchObject({ ok: true, body: false });
    });

    it('[10 §12.1] delete removes a key', async () => {
      const { ask, client } = await setup();
      await client.set('a', 1);
      await client.set('b', 2);

      await expect(ask('delete', { key: 'a' })).resolves.toMatchObject({ ok: true, body: true });

      await expect(client.has('a')).resolves.toBe(false);
      await expect(client.get('b')).resolves.toBe(2);
    });

    it('[10 §12.1] delete of a never-set key resolves true', async () => {
      const { ask } = await setup();

      await expect(ask('delete', { key: 'nothing' })).resolves.toMatchObject({
        ok: true,
        body: true,
      });
    });

    it('[10 §12.1] set echoes exactly its value, an array too; get reads it back', async () => {
      const { ask } = await setup();
      const values: readonly Value[] = [
        'text',
        0,
        false,
        null,
        ['DI.01', 'DI.02'],
        { enabled: ['temperature'] },
      ];

      for (const [index, value] of values.entries()) {
        const key = `group.${String(index)}`;
        await expect(ask('set', { key, value })).resolves.toMatchObject({ ok: true });
        await expect(ask('set', { key, value })).resolves.toHaveProperty('body', value);
        await expect(ask('get', { key })).resolves.toHaveProperty('body', value);
      }
    });

    it('[10 §12.1] list gives the stored keys', async () => {
      const { client } = await setup();
      await expect(client.list()).resolves.toEqual([]);

      await client.set('a.1', 1);
      await client.set('b:2', 2);
      await client.set('a.1', 3);

      expect([...(await client.list())].sort()).toEqual(['a.1', 'b:2']);
    });

    it('[10 §12.1] batch applies its ops in order', async () => {
      const { ask, client } = await setup();
      await client.set('old', 1);

      await expect(
        ask('batch', {
          ops: [
            { op: 'set', key: 'gone', value: 1 },
            { op: 'delete', key: 'gone' },
            { op: 'delete', key: 'old' },
            { op: 'set', key: 'old', value: 2 },
            { op: 'set', key: 'new', value: 3 },
            { op: 'set', key: 'new', value: 4 },
          ],
        }),
      ).resolves.toMatchObject({ ok: true, body: true });

      await expect(client.has('gone')).resolves.toBe(false);
      await expect(client.get('old')).resolves.toBe(2);
      await expect(client.get('new')).resolves.toBe(4);
    });

    it('[10 §12.1] a batch with an invalid last op applies none', async () => {
      const { ask, client } = await setup();
      await client.set('kept', 1);
      await client.set('changed', 1);

      await expect(
        ask('batch', {
          ops: [
            { op: 'set', key: 'new', value: 2 },
            { op: 'set', key: 'changed', value: 2 },
            { op: 'delete', key: 'kept' },
            { op: 'set', key: 7, value: 2 },
          ],
        }),
      ).resolves.toMatchObject({ ok: false, error: { kind: 'bad-payload' } });

      expect([...(await client.list())].sort()).toEqual(['changed', 'kept']);
      await expect(client.get('changed')).resolves.toBe(1);
    });

    it("[10 §12.1] kvClient's default target is the store", async () => {
      const { ask, client } = await setup();

      await client.set('a', 'b');

      await expect(ask('get', { key: 'a' })).resolves.toMatchObject({ ok: true, body: 'b' });
    });
  });
}
