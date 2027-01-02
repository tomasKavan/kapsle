import { FakeKapsleClient } from '@kapsle/client/testing';
import { driverId, type DriverKitIntrospection } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import type { AppHost } from '../app-host.js';
import type { DriverHost } from '../driver-host.js';
import type { ExtensionHost } from '../extension-host.js';
import type { NotificationSpec } from '../notification-spec.js';
import type { ProofRequest } from '../proof.js';
import { inspectorHostContract } from './contract/index.js';
import { FakeAppHost, FakeDriverHost, FakeInspectorHost, FakeNotification } from './index.js';
import { callUntyped } from './untyped-fixtures.js';

const RO = 'ONB:2.unipi.ro.04';
const SCAN: NotificationSpec = { mode: 'sticky', tone: 'info', title: 'Scan', progress: 'spinner' };

const NEED: ProofRequest = {
  address: RO,
  method: 'SET',
  kinds: ['pin', 'password'],
  nonce: 'n-1',
  exp: 1_800_000_000,
};

const introspection = (n: number): DriverKitIntrospection => ({
  driverId: driverId('dali1'),
  driverTypeName: 'dali',
  type: 'driver-kit',
  form: 'full',
  generation: { epoch: 'e1', n },
  kinds: {},
  devices: [],
});

describe('fake hosts: the interface', () => {
  it('[basics/03 §1.1.6] FakeAppHost is the AppHost of its instance', () => {
    const instance = { id: 'roof', label: 'Roof', config: { inverter: 'inv1' } };
    const host: AppHost<{ inverter: string }> = new FakeAppHost({ instance });

    expect(host.instance).toEqual(instance);
  });

  it('[basics/03 §1.1.6] FakeDriverHost is the DriverHost of its driver', () => {
    const host: DriverHost = new FakeDriverHost({
      driverId: driverId('dali1'),
      introspection: introspection(1),
    });
    expect(host.driverId).toBe('dali1');
    expect(host.introspection.value.generation.n).toBe(1);

    host.introspection.value = introspection(2);

    expect(host.introspection.value.generation.n).toBe(2);
  });

  it('[basics/03 §1.1.6] FakeInspectorHost is an ExtensionHost', () => {
    const host: ExtensionHost = new FakeInspectorHost();

    expect(host.t('Solar')).toBe('Solar');
  });

  it('[basics/03 §1.1.6] its client is a FakeKapsleClient, the given one or a new one', () => {
    const client = new FakeKapsleClient();

    expect(new FakeInspectorHost({ client }).client).toBe(client);
    expect(new FakeInspectorHost().client).toBeInstanceOf(FakeKapsleClient);
  });
});

describe('fake hosts: control', () => {
  it('[basics/03 §1.1.6] `allow` sets what `can` says for one address and operation', () => {
    const host = new FakeInspectorHost();

    host.allow(RO, 'write', false);
    expect(host.can(RO, 'write')).toBe(false);
    expect(host.can(RO, 'read')).toBe(true);

    host.allow(RO, 'write', true);
    expect(host.can(RO, 'write')).toBe(true);
  });

  it('[basics/03 §1.1.6] a `confirm` can be answered before it is asked', async () => {
    const host = new FakeInspectorHost();
    host.answerConfirm(true);
    host.answerConfirm(false);

    await expect(host.confirm({ title: 'Restart?' })).resolves.toBe(true);
    await expect(host.confirm({ title: 'Remove?' })).resolves.toBe(false);
  });

  it('[basics/03 §1.1.6] open `confirm`s are answered in their order', async () => {
    const host = new FakeInspectorHost();
    const answers = Promise.all([
      host.confirm({ title: 'Restart?' }),
      host.confirm({ title: 'Remove?' }),
    ]);

    host.answerConfirm(false);
    host.answerConfirm(true);

    await expect(answers).resolves.toEqual([false, true]);
  });

  it('[34-02-03 §5] `askProof` resolves with what the user entered, `null` when cancelled', async () => {
    const host = new FakeInspectorHost();
    const entry = { kind: 'pin', pin: '1234' } as const;

    const entered = host.askProof(NEED);
    host.answerProof(entry);
    await expect(entered).resolves.toEqual(entry);

    const cancelled = host.askProof(NEED);
    host.answerProof(null);
    await expect(cancelled).resolves.toBeNull();

    // the log
    expect(host.proofs).toEqual([NEED, NEED]);
  });

  it('[basics/03 §1.1.6] only a mounted host has a `page`', () => {
    expect(new FakeInspectorHost({ mounted: true }).page).toBeDefined();
    expect(new FakeInspectorHost().page).toBeUndefined();
  });

  it('[07 §7] `t` gives the text in the chosen language, else in `en`', () => {
    const host = new FakeInspectorHost({ lang: 'cs' });
    const text = { en: 'Solar board', cs: 'Solární panel' };

    expect(host.t(text)).toBe('Solární panel');
    expect(host.t({ en: 'Solar board' })).toBe('Solar board');
    expect(host.t('Solar board')).toBe('Solar board');

    host.lang = 'en';
    expect(host.t(text)).toBe('Solar board');
  });

  it('[07 §7] without a chosen language `t` gives `en`', () => {
    expect(new FakeInspectorHost().t({ cs: 'Panel', en: 'Board' })).toBe('Board');
  });

  it('[34-02-03 §5] `t` takes a text without `en` in the chosen language, and throws without it', () => {
    const host = new FakeInspectorHost({ lang: 'cs' });
    expect(host.t({ cs: 'Panel' })).toBe('Panel');

    host.lang = 'de';
    expect(() => host.t({ cs: 'Panel' })).toThrow();
  });

  it('[basics/03 §1.1.6] only an action of an open `confirm` notification can be picked', () => {
    const actions = [{ id: 'retry', label: 'Retry' }];
    const confirm = new FakeNotification({ ...SCAN, mode: 'confirm', actions });
    const sticky = new FakeNotification(SCAN);

    expect(() => {
      confirm.pick('other');
    }).toThrow();
    expect(() => {
      sticky.pick('retry');
    }).toThrow();

    confirm.cancel();
    expect(() => {
      confirm.pick('retry');
    }).toThrow();
  });
});

describe('fake hosts: log', () => {
  it('[basics/03 §1.1.6] a notification keeps its updates and what it shows now', () => {
    const host = new FakeInspectorHost();

    const sent = host.notify(SCAN);
    sent.update({ progress: 0.5 });
    sent.update({ mode: 'flash', tone: 'success' });

    expect(host.notifications).toEqual([sent]);
    expect(sent.updates).toEqual([{ progress: 0.5 }, { mode: 'flash', tone: 'success' }]);
    expect(sent.spec).toEqual({ mode: 'flash', tone: 'success', title: 'Scan' });
    expect(sent.cancelled).toBe(false);
  });

  it('[basics/03 §1.1.6] a cancelled notification stays in the log and takes no update', () => {
    const host = new FakeInspectorHost();

    const sent = host.notify(SCAN);
    sent.cancel();
    sent.update({ progress: 1 });

    expect(host.notifications).toEqual([sent]);
    expect(sent.cancelled).toBe(true);
    expect(sent.updates).toEqual([]);
    expect(sent.spec).toEqual(SCAN);
  });

  it('[basics/03 §1.1.6] it keeps every `confirm` request', async () => {
    const host = new FakeInspectorHost();
    const request = { title: 'Switch the relay?', details: [{ label: 'Address', value: RO }] };
    host.answerConfirm(true);

    await host.confirm(request);

    expect(host.confirms).toEqual([request]);
  });

  it('[basics/03 §1.1.6] it keeps the navigation and the labels of the menu item', () => {
    const host = new FakeAppHost({ instance: { id: 'roof', label: 'Roof', config: null } });

    host.nav.to('history');
    host.nav.to('');
    host.menu.setLabel({ en: 'Roof 4 kW' });

    expect(host.navigation).toEqual(['history', '']);
    expect(host.menuLabels).toEqual([{ en: 'Roof 4 kW' }]);
  });

  it('[basics/03 §1.1.6] the page keeps title, crumbs, actions and banners', () => {
    const { page } = new FakeInspectorHost({ mounted: true });
    const crumbs = [{ label: 'Roof', to: '' }, { label: 'History' }];
    const actions = [{ id: 'export', label: 'Export', run: () => undefined }];
    const stale = { tone: 'warning', text: 'No data for 5 min' } as const;
    const lost = { tone: 'error', text: 'Inverter offline' } as const;

    page?.title('History');
    page?.crumbs(crumbs);
    page?.actions(actions);
    const shown = page?.banner(stale);
    page?.banner(lost);
    shown?.cancel();

    expect(page?.titleCalls).toEqual(['History']);
    expect(page?.crumbsCalls).toEqual([crumbs]);
    expect(page?.actionsCalls).toEqual([actions]);
    expect(page?.banners).toEqual([
      { banner: stale, cancelled: true },
      { banner: lost, cancelled: false },
    ]);
  });
});

describe('fake hosts: wrong arguments', () => {
  const NO_EN = { cs: 'Střecha' };

  it('[34-02-03 §5] `menu.setLabel` throws, and the label is not in the log', () => {
    const host = new FakeAppHost({ instance: { id: 'roof', label: 'Roof', config: null } });
    host.menu.setLabel('Roof 4 kW');

    for (const label of [NO_EN, undefined]) {
      expect(() => callUntyped(host.menu, 'setLabel', label)).toThrow('menu.setLabel: ');
    }

    expect(host.menuLabels).toEqual(['Roof 4 kW']);
  });

  it.each<readonly [string, readonly unknown[]]>([
    ['title', [NO_EN, undefined]],
    ['crumbs', [[{ label: NO_EN }], [{ to: '' }]]],
    ['actions', [[{ id: 'add', label: NO_EN, run: () => undefined }], [{ id: 'add' }]]],
    ['banner', [{ tone: 'error', text: NO_EN }, { text: 'Inverter offline' }]],
  ])('[34-02-03 §5] `page.%s` throws, and the call is not in the log', (call, wrong) => {
    const { page } = new FakeInspectorHost({ mounted: true });
    if (page === undefined) throw new Error('a mounted host has a page');

    for (const argument of wrong) {
      expect(() => callUntyped(page, call, argument)).toThrow(`page.${call}: `);
    }

    const { titleCalls, crumbsCalls, actionsCalls, banners } = page;
    expect([titleCalls, crumbsCalls, actionsCalls, banners]).toEqual([[], [], [], []]);
  });

  it('[34-02-03 §5] a wrong `notify`, `update` or `confirm` is not in the log', async () => {
    const host = new FakeInspectorHost();
    const sent = host.notify(SCAN);

    expect(() => callUntyped(host, 'notify', { ...SCAN, title: NO_EN })).toThrow('notify: title');
    expect(() => callUntyped(sent, 'update', { title: NO_EN })).toThrow('update: title');
    const refused = expect(callUntyped(host, 'confirm', { title: NO_EN })).rejects.toThrow(
      'confirm: title',
    );
    // a question that was asked all the same settles too
    host.answerConfirm(true);
    await refused;

    expect(host.notifications).toEqual([sent]);
    expect(sent.updates).toEqual([]);
    expect(sent.spec).toEqual(SCAN);
    expect(host.confirms).toEqual([]);
  });
});

inspectorHostContract(() => {
  const host = new FakeInspectorHost();
  return {
    host,
    pick: (notification, actionId) => {
      const sent = host.notifications.find((one) => one === notification);
      if (sent === undefined) throw new Error('not a notification of this host');
      sent.pick(actionId);
      return Promise.resolve();
    },
    answerConfirm: (agreed) => {
      host.answerConfirm(agreed);
      return Promise.resolve();
    },
  };
});
