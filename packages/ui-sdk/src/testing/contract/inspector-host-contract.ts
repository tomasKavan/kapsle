import { describe, expect, it } from 'vitest';

import type { InspectorHost } from '../../inspector-host.js';
import type { NotificationHandle } from '../../notification-handle.js';
import type { NotificationSpec } from '../../notification-spec.js';
import { callUntyped } from '../untyped-fixtures.js';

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

const SCAN: NotificationSpec = {
  mode: 'sticky',
  tone: 'info',
  title: { en: 'Scanning' },
  progress: 0.5,
};
const SAVED: NotificationSpec = { mode: 'flash', tone: 'success', title: { en: 'Saved' } };
const ACTIONS: NonNullable<NotificationSpec['actions']> = [{ id: 'other', label: { en: 'Other' } }];
/** A text without `en`. */
const NO_EN = { cs: 'Hledání' };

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

    it.each<readonly [string, string, unknown]>([
      ['a title without `en`', 'title', { ...SCAN, title: NO_EN }],
      ['no tone', 'tone', { mode: 'flash', title: { en: 'Saved' } }],
      ['`progress` on a flash', 'progress', { ...SAVED, progress: 0.5 }],
      ['`actions` on a flash', 'actions', { ...SAVED, actions: ACTIONS }],
      ['`actions` on a sticky', 'actions', { ...SCAN, actions: ACTIONS }],
    ])('[34-02-03 §5] `notify` throws on %s', async (_what, member, spec) => {
      const { host } = await make();

      expect(() => callUntyped(host, 'notify', spec)).toThrow(`notify: ${member}`);
    });

    it.each<readonly [string, string, unknown]>([
      ['a title without `en`', 'title', { title: NO_EN }],
      ['an action without label', 'actions[0].label', { actions: [{ id: 'other' }] }],
      ['`flash` and `progress` together', 'progress', { mode: 'flash', progress: 1 }],
    ])(
      '[34-02-03 §5] `update` throws on %s, and the question can still be answered',
      async (_what, member, patch) => {
        const h = await make();
        const notification = h.host.notify(QUESTION);

        expect(() => callUntyped(notification, 'update', patch)).toThrow(`update: ${member}`);

        notification.update({ title: { en: 'The scan found 4 devices' } });
        await h.pick(notification, 'ignore');
        await expect(notification.result).resolves.toBe('ignore');
      },
    );

    it('[34-02-03 §5] `update` throws on what the shown mode may not have', async () => {
      const { host } = await make();
      const [flash, sticky] = [host.notify(SAVED), host.notify(SCAN)];

      expect(() => {
        flash.update({ progress: 1 });
      }).toThrow('update: progress');
      expect(() => {
        sticky.update({ actions: ACTIONS });
      }).toThrow('update: actions');
    });

    it('[34-02-03 §5] a sticky with `progress` becomes a flash, which then takes none', async () => {
      const { host } = await make();
      const notification = host.notify(SCAN);

      notification.update({ mode: 'flash', title: { en: 'Scan done' } });
      notification.update({ tone: 'success' });

      expect(() => {
        notification.update({ progress: 1 });
      }).toThrow('update: progress');
    });

    it('[34-02-03 §5] a confirm that became a flash has lost its actions', async () => {
      const h = await make();
      const notification = h.host.notify({ ...QUESTION, progress: 'spinner' });

      notification.update({ mode: 'flash' });
      notification.update({ mode: 'confirm' });

      await expect((async () => h.pick(notification, 'ignore'))()).rejects.toThrow();
    });

    it('[34-02-03 §5] an `update` member that is `undefined` leaves what was shown', async () => {
      const h = await make();
      const notification = h.host.notify(QUESTION);

      callUntyped(notification, 'update', {
        mode: undefined,
        title: undefined,
        actions: undefined,
      });

      await h.pick(notification, 'add');
      await expect(notification.result).resolves.toBe('add');
    });

    it.each<readonly [string, unknown]>([
      ['a title without `en`', { title: NO_EN }],
      ['no title', { tone: 'error' }],
    ])(
      '[34-02-03 §5] `confirm` rejects on %s, and the user is asked nothing',
      async (_what, request) => {
        const h = await make();

        // a throw would fail the case here
        const refused = expect(callUntyped(h.host, 'confirm', request)).rejects.toThrow(
          'confirm: title',
        );
        // the answer goes to the only question there is
        const answer = h.host.confirm({ title: { en: 'Restart the inverter?' } });
        await h.answerConfirm(true);

        await refused;
        await expect(answer).resolves.toBe(true);
      },
    );
  });
}
