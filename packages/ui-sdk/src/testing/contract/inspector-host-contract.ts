import { describe, expect, it } from 'vitest';

import type { InspectorHost } from '../../inspector-host.js';
import type { NotificationHandle } from '../../notification-handle.js';
import type { NotificationSpec } from '../../notification-spec.js';

/** A host and the user in front of it. */
export interface InspectorHostHarness {
  /** Its module has no data yet. */
  readonly host: InspectorHost;
  /** The user picks an action of an open `confirm` notification of `host`. */
  pick(notification: NotificationHandle, actionId: string): Promise<void>;
  /** The user answers the open `host.confirm`. */
  answerConfirm(agreed: boolean): Promise<void>;
}

const QUESTION: NotificationSpec = {
  mode: 'confirm',
  tone: 'warning',
  title: { en: 'The scan found 3 devices' },
  actions: [
    { id: 'add', label: { en: 'Add' }, primary: true },
    { id: 'ignore', label: { en: 'Ignore' } },
  ],
};

/**
 * What every `InspectorHost` promises (34-02-03 §5, §10).
 *
 * @param make a new harness for each case
 */
export function inspectorHostContract(
  make: () => InspectorHostHarness | Promise<InspectorHostHarness>,
): void {
  describe('inspectorHostContract', () => {
    describe.each(['user', 'shared'] as const)('data.%s', (scope) => {
      it('[34-02-03 §10] `get` of a missing key is `undefined`; after `set` it is the value', async () => {
        const data = (await make()).host.data[scope];
        await expect(data.get('range')).resolves.toBeUndefined();

        await data.set('range', '7d');
        await expect(data.get('range')).resolves.toBe('7d');

        await data.set('range', { days: [1, 2] });
        await expect(data.get('range')).resolves.toEqual({ days: [1, 2] });
      });

      it('[34-02-03 §10] a removed key is `undefined` and not in `list`', async () => {
        const data = (await make()).host.data[scope];
        await data.set('range', '7d');
        await data.set('zoom', 2);

        await data.remove('range');

        await expect(data.get('range')).resolves.toBeUndefined();
        await expect(data.list()).resolves.toEqual(['zoom']);
      });

      it('[34-02-03 §10] `set` of `null` removes the key', async () => {
        const data = (await make()).host.data[scope];
        await data.set('range', '7d');

        await data.set('range', null);

        await expect(data.get('range')).resolves.toBeUndefined();
        await expect(data.list()).resolves.toEqual([]);
      });

      it('[34-02-03 §10] `list` gives the keys as the module wrote them, or those with a prefix', async () => {
        const data = (await make()).host.data[scope];
        await expect(data.list()).resolves.toEqual([]);
        for (const key of ['chart.range', 'chart.zoom', 'tab']) await data.set(key, 1);

        expect([...(await data.list())].sort()).toEqual(['chart.range', 'chart.zoom', 'tab']);
        expect([...(await data.list('chart.'))].sort()).toEqual(['chart.range', 'chart.zoom']);
        await expect(data.list('none.')).resolves.toEqual([]);
      });
    });

    it('[34-02-03 §10] `user` and `shared` are apart', async () => {
      const { user, shared } = (await make()).host.data;

      await user.set('range', '7d');
      await expect(shared.get('range')).resolves.toBeUndefined();
      await expect(shared.list()).resolves.toEqual([]);

      await shared.set('range', '1d');
      await expect(user.get('range')).resolves.toBe('7d');
    });

    it('[34-02-03 §5] a `confirm` notification resolves with the id of the picked action', async () => {
      const h = await make();
      const notification = h.host.notify(QUESTION);

      await h.pick(notification, 'ignore');

      await expect(notification.result).resolves.toBe('ignore');
    });

    it('[34-02-03 §5] a cancelled `confirm` notification resolves with `null`', async () => {
      const { host } = await make();
      const notification = host.notify(QUESTION);

      notification.cancel();

      await expect(notification.result).resolves.toBeNull();
    });

    it.each([true, false])(
      '[34-02-03 §5] `host.confirm` resolves with the answer of the user: %s',
      async (agreed) => {
        const h = await make();
        const answer = h.host.confirm({ title: { en: 'Restart the inverter?' } });

        await h.answerConfirm(agreed);

        await expect(answer).resolves.toBe(agreed);
      },
    );
  });
}
