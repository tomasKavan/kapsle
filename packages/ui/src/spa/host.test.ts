import type { Control, LanguageTag } from '@kapsle/client';
import { FakeKapsleClient } from '@kapsle/client/testing';
import { FakeLogger } from '@kapsle/module-sdk/testing';
import type { AppHost, ExtensionHost, NotificationSpec } from '@kapsle/ui-sdk';
import { describe, expect, it } from 'vitest';

import { appEntry, callUntyped, FakeShell, flush } from '../testing/spa-fixtures.js';
import { createAppHosts, createExtensionHost, type AppHosts } from './host.js';

const SOLAR = appEntry('acme.solar-board', 'multi');
const ROOF: AppHost['instance'] = { id: 'roof', label: 'Roof', config: { inverter: 'inv1' } };
const POWER = 'inv1:power';
const SCAN: NotificationSpec = { mode: 'sticky', tone: 'info', title: 'Scan', progress: 0.5 };
/** A text without `en`. */
const NO_EN = { cs: 'Střecha' };
/** A control message of an extension. */
const SET_LANG: Control = { type: 'setLang', lang: ['cs', 'en'] };

interface World {
  readonly client: FakeKapsleClient;
  readonly shell: FakeShell;
  /** Every path of `navigate`. */
  readonly paths: string[];
  readonly log: FakeLogger;
  readonly hosts: AppHosts;
}

function world(languages: readonly LanguageTag[] = ['en']): World {
  const client = new FakeKapsleClient();
  const shell = new FakeShell();
  const paths: string[] = [];
  const log = new FakeLogger();
  const hosts = createAppHosts({
    client,
    can: () => true,
    shell,
    navigate: (path) => {
      paths.push(path);
    },
    languages,
    log,
  });
  return { client, shell, paths, log, hosts };
}

/** What `host` hears of `POWER`. */
function listen({ client }: AppHost): unknown[] {
  const heard: unknown[] = [];
  client.subscribe(POWER, ({ value }) => {
    heard.push(value);
  });
  return heard;
}

describe('createAppHosts', () => {
  it('[34-02-03 §5] a host has the instance it is for', () => {
    const { hosts } = world();

    expect(hosts.view(SOLAR, ROOF).host.instance).toEqual(ROOF);
    expect(hosts.background(SOLAR, ROOF).host.instance).toEqual(ROOF);
  });

  it('[34-02-03 §5] the subscriptions of a view end with it; those of others to the same address stay', async () => {
    const { client, hosts } = world();
    const [view, other] = [hosts.view(SOLAR, ROOF), hosts.view(SOLAR, ROOF)];
    const background = hosts.background(SOLAR, ROOF);
    const heard = [view, other, background].map(({ host }) => listen(host));
    await flush();

    view.end();
    client.push(POWER, 4);
    await flush();
    expect(heard).toEqual([[], [4], [4]]);

    other.end();
    background.end();
    expect(client.subscriptions).toEqual([]);
  });

  it('[34-02-03 §5] a module that closes its client does not close the session', async () => {
    const { client, hosts } = world();
    const [first, second] = [hosts.view(SOLAR, ROOF), hosts.view(SOLAR, ROOF)];
    const heard = [first, second].map(({ host }) => listen(host));
    await flush();

    first.host.client.close();
    client.push(POWER, 4);
    await flush();

    expect(client.state).toBe('open');
    expect(heard).toEqual([[], [4]]);
  });

  it.each(['view', 'background'] as const)(
    '[34-02-03 §12] `client.reconnect()` of a %s does not reach the session, also after its end',
    (kind) => {
      const { client, hosts } = world();
      const module = hosts[kind](SOLAR, ROOF);
      client.drop();

      module.host.client.reconnect();
      expect(client.reconnects).toBe(0);

      module.end();
      module.host.client.reconnect();
      expect(client.reconnects).toBe(0);
    },
  );

  it.each(['view', 'background'] as const)(
    '[34-02-03 §12] `client.send()` of a %s does not reach the session, also after its end',
    (kind) => {
      const { client, hosts } = world();
      const module = hosts[kind](SOLAR, ROOF);

      module.host.client.send(SET_LANG);
      expect(client.sent).toEqual([]);

      module.end();
      module.host.client.send(SET_LANG);
      expect(client.sent).toEqual([]);
    },
  );

  it.each([
    ['history', '/apps/acme.solar-board/roof/history'],
    ['history?range=7d', '/apps/acme.solar-board/roof/history?range=7d'],
    ['', '/apps/acme.solar-board/roof'],
  ])('[34-02-03 §5] `nav.to(%j)` goes to a path of the instance', (path, expected) => {
    const { hosts, paths } = world();

    hosts.view(SOLAR, ROOF).host.nav.to(path);

    expect(paths).toEqual([expected]);
  });

  // more spellings are in routes.test.ts
  it.each(['../yard', '/logs', 'https://evil.example/x'])(
    '[34-02-03 §5] `nav.to` stays in the namespace: %s',
    (path) => {
      const { hosts, paths } = world();

      hosts.view(SOLAR, ROOF).host.nav.to(path);

      expect(paths).toHaveLength(1);
      const url = new URL(paths[0] ?? '', 'http://node.example');
      expect(url.origin).toBe('http://node.example');
      expect(`${url.pathname}/`).toMatch(/^\/apps\/acme\.solar-board\/roof\//);
    },
  );

  it('[34-02-03 §5] `page` is there in a mounted view only, and is cleared with it', () => {
    const { shell, hosts } = world();

    expect(hosts.background(SOLAR, ROOF).host.page).toBeUndefined();
    expect(shell.pages).toEqual([]);

    const view = hosts.view(SOLAR, ROOF);
    view.host.page?.title('History');
    expect(shell.pages.map(({ page, closed }) => [page.titleCalls, closed])).toEqual([
      [['History'], false],
    ]);

    view.end();
    expect(shell.pages.map(({ closed }) => closed)).toEqual([true]);
  });

  it('[34-02-03 §5] `menu.setLabel` names the item of its own instance', () => {
    const { shell, hosts } = world();

    hosts.background(SOLAR, ROOF).host.menu.setLabel({ en: 'Roof 4 kW' });

    expect(shell.menuLabels).toEqual([
      { namespace: '/apps/acme.solar-board/roof', text: { en: 'Roof 4 kW' } },
    ]);
  });

  it.each([
    ['fixed', 'app.acme.app.'],
    ['single', 'app.acme.app.'],
    ['multi', 'app.acme.app.roof.'],
  ] as const)(
    '[34-02-03 §12] the data of a %s app has the prefix of §10',
    async (instances, prefix) => {
      const { client, hosts } = world();
      const app = appEntry('acme.app', instances);
      const id = instances === 'fixed' ? app.id : 'roof';
      const { host } = hosts.view(app, { ...ROOF, id });
      for (const scope of ['user', 'shared'] as const) {
        client.answer(`$ext.inspector.${scope}.${prefix}range`, 'set', (value) => value);
      }

      await host.data.user.set('range', '7d');
      await host.data.shared.set('range', '1d');

      expect(client.requests).toEqual([
        { op: 'set', address: `$ext.inspector.user.${prefix}range`, payload: '7d' },
        { op: 'set', address: `$ext.inspector.shared.${prefix}range`, payload: '1d' },
      ]);
    },
  );

  it.each<[string, readonly LanguageTag[], string]>([
    ['the language of the browser', ['cs', 'de'], 'Panel'],
    ['its primary subtag', ['cs-CZ', 'de'], 'Panel'],
    ['the next one it prefers', ['fr', 'de-AT'], 'Tafel'],
    ['`en`', ['fr'], 'Board'],
  ])('[07 §7] `t` takes %s', (_name, languages, expected) => {
    const { shell, log, hosts } = world(languages);
    const text = { en: 'Board', cs: 'Panel', de: 'Tafel' };

    expect(hosts.view(SOLAR, ROOF).host.t(text)).toBe(expected);
    expect(createExtensionHost(() => undefined, { shell, languages, log }).t(text)).toBe(expected);
  });

  it('[34-02-03 §5] `t` takes a text without `en` in a language of the user, and throws without one', () => {
    for (const languages of [['de', 'cs-CZ'], ['de']]) {
      const { shell, log, hosts } = world(languages);
      const all = [
        hosts.view(SOLAR, ROOF).host,
        createExtensionHost(() => undefined, { shell, languages, log }),
      ];
      for (const host of all) {
        if (languages.length > 1) expect(host.t(NO_EN)).toBe('Střecha');
        else expect(() => host.t(NO_EN)).toThrow();
      }
    }
  });
});

describe('createAppHosts: wrong arguments', () => {
  const run = (): void => undefined;

  it.each<readonly [string, string, unknown]>([
    ['a title without `en`', 'title', { ...SCAN, title: NO_EN }],
    ['no tone', 'tone', { mode: 'flash', title: 'Saved' }],
  ])('[34-02-03 §5] `notify` throws on %s, and nothing is shown', (_what, member, spec) => {
    const { shell, hosts } = world();
    const { host } = hosts.background(SOLAR, ROOF);

    expect(() => callUntyped(host, 'notify', spec)).toThrow(`notify: ${member}`);

    expect(shell.shown.notifications).toEqual([]);
  });

  it('[34-02-01 §10] a `flash` with `progress` is refused, the call throws', () => {
    const { shell, hosts } = world();
    const { host } = hosts.background(SOLAR, ROOF);

    expect(() => host.notify({ ...SCAN, mode: 'flash' })).toThrow('notify: progress');

    expect(shell.shown.notifications).toEqual([]);
  });

  it('[34-02-03 §5] a wrong `update` throws and changes nothing; a right one still works', () => {
    const { shell, hosts } = world();
    const handle = hosts.background(SOLAR, ROOF).host.notify(SCAN);
    const updates = (): unknown => shell.shown.notifications.map((shown) => shown.updates);

    for (const [member, patch] of [
      ['title', { title: NO_EN }],
      ['actions', { actions: [{ id: 'add' }] }],
    ] as const) {
      expect(() => callUntyped(handle, 'update', patch)).toThrow(`update: ${member}`);
    }
    expect(updates()).toEqual([[]]);

    handle.update({ progress: 1 });
    expect(updates()).toEqual([[{ progress: 1 }]]);
  });

  it('[34-02-03 §5] `update` knows the mode after the updates before it', () => {
    const { shell, hosts } = world();
    const handle = hosts.background(SOLAR, ROOF).host.notify(SCAN);
    handle.update({ mode: 'flash' });

    expect(() => {
      handle.update({ progress: 1 });
    }).toThrow('update: progress');

    expect(shell.shown.notifications.map(({ updates }) => updates)).toEqual([[{ mode: 'flash' }]]);
  });

  it.each<readonly [string, unknown]>([
    ['a title without `en`', { title: NO_EN }],
    ['no title', { tone: 'error' }],
  ])('[34-02-03 §5] `confirm` rejects on %s, and nothing is asked', async (_what, request) => {
    const { shell, hosts } = world();
    const { host } = hosts.view(SOLAR, ROOF);

    // a throw would fail the case here
    const refused = callUntyped(host, 'confirm', request);

    await expect(refused).rejects.toThrow('confirm: title');
    expect(shell.shown.confirms).toEqual([]);
  });

  it('[34-02-03 §5] `menu.setLabel` throws, and the item keeps its label', () => {
    const { shell, hosts } = world();
    const { menu } = hosts.background(SOLAR, ROOF).host;
    menu.setLabel('Roof 4 kW');

    for (const label of [NO_EN, undefined]) {
      expect(() => callUntyped(menu, 'setLabel', label)).toThrow('menu.setLabel: ');
    }

    expect(shell.menuLabels.map(({ text }) => text)).toEqual(['Roof 4 kW']);
  });

  it.each<readonly [string, unknown, readonly unknown[]]>([
    ['title', 'History', [NO_EN, undefined]],
    ['crumbs', [{ label: 'Drawers' }], [[{ label: NO_EN }], [{ to: '' }]]],
    [
      'actions',
      [{ id: 'add', label: 'Add', run }],
      [[{ id: 'add', label: NO_EN, run }], [{ id: 'add', run }]],
    ],
    [
      'banner',
      { tone: 'error', text: 'Inverter offline' },
      [{ tone: 'error', text: NO_EN }, { text: 'Inverter offline' }],
    ],
  ])('[34-02-03 §5] `page.%s` throws, and what was shown stays', (call, right, wrong) => {
    const { shell, hosts } = world();
    const { page } = hosts.view(SOLAR, ROOF).host;
    if (page === undefined) throw new Error('a view has a page');
    callUntyped(page, call, right);

    for (const argument of wrong) {
      expect(() => callUntyped(page, call, argument)).toThrow(`page.${call}: `);
    }

    const counts = shell.pages.map(({ page: { titleCalls, crumbsCalls, actionsCalls, banners } }) =>
      [titleCalls, crumbsCalls, actionsCalls, banners].map(({ length }) => length),
    );
    const expected = ['title', 'crumbs', 'actions', 'banner'].map((it) => (it === call ? 1 : 0));
    expect(counts).toEqual([expected]);
  });
});

describe('createAppHosts: callbacks that throw', () => {
  it('[34-02-03 §5] `run` of a page action and of a banner action is logged and does not throw', () => {
    const { shell, log, hosts } = world();
    const { page } = hosts.view(SOLAR, ROOF).host;
    const ofPage = new Error('nothing to add');
    const ofBanner = new Error('nothing to retry');
    const failing = (error: Error) => (): void => {
      throw error;
    };

    page?.actions([{ id: 'add', label: 'Add', run: failing(ofPage) }]);
    page?.banner({
      tone: 'error',
      text: 'Inverter offline',
      action: { id: 'retry', label: 'Retry', run: failing(ofBanner) },
    });
    const shown = shell.pages[0]?.page;
    shown?.actionsCalls[0]?.[0]?.run();
    shown?.banners[0]?.action?.run();

    expect(log.entries).toEqual([
      expect.objectContaining({ level: 'error', err: ofPage }),
      expect.objectContaining({ level: 'error', err: ofBanner }),
    ]);
  });
});

describe('createExtensionHost: wrong arguments and callbacks', () => {
  interface ExtensionWorld {
    readonly client: FakeKapsleClient;
    readonly shell: FakeShell;
    readonly log: FakeLogger;
    readonly host: ExtensionHost;
  }

  function extensionWorld(): ExtensionWorld {
    const client = new FakeKapsleClient();
    const shell = new FakeShell();
    const log = new FakeLogger();
    const host = createExtensionHost(() => client, { shell, languages: ['en'], log });
    return { client, shell, log, host };
  }

  it('[34-02-03 §5] a wrong `notify` throws and nothing is shown, and a wrong `update` of its handle', () => {
    const { shell, host } = extensionWorld();
    for (const [member, spec] of [
      ['title', { ...SCAN, title: NO_EN }],
      ['tone', { mode: 'flash', title: 'Saved' }],
    ] as const) {
      expect(() => callUntyped(host, 'notify', spec)).toThrow(`notify: ${member}`);
    }
    expect(shell.shown.notifications).toEqual([]);

    const handle = host.notify(SCAN);
    expect(() => callUntyped(handle, 'update', { title: NO_EN })).toThrow('update: title');

    expect(shell.shown.notifications).toEqual([{ spec: SCAN, updates: [] }]);
  });

  it('[34-02-03 §5] a subscriber that throws is logged, and another one gets the event', async () => {
    const { client, log, host } = extensionWorld();
    const failure = new Error('no such language');
    const heard: unknown[] = [];
    host.client?.subscribe(POWER, () => {
      throw failure;
    });
    host.client?.subscribe(POWER, ({ value }) => {
      heard.push(value);
    });
    await flush();

    client.push(POWER, 4);

    expect(heard).toEqual([4]);
    expect(log.entries).toEqual([expect.objectContaining({ level: 'error', err: failure })]);
  });

  it('[34-02-03 §5] a listener of `onState` that throws is logged, and another one is told', () => {
    const { client, log, host } = extensionWorld();
    const failure = new Error('no such state');
    const told: unknown[] = [];
    host.client?.onState(() => {
      throw failure;
    });
    host.client?.onState((state) => {
      told.push(state);
    });

    client.drop();

    expect(told).toEqual(['reconnecting']);
    expect(log.entries).toEqual([expect.objectContaining({ level: 'error', err: failure })]);
  });
});

describe('createExtensionHost', () => {
  it('[34-02-03 §5] it has a client from the first server hello on', () => {
    const client = new FakeKapsleClient();
    const session: { client?: FakeKapsleClient } = {};
    const host = createExtensionHost(() => session.client, {
      shell: new FakeShell(),
      languages: ['en'],
      log: new FakeLogger(),
    });
    expect(host.client).toBeUndefined();

    session.client = client;

    expect(host.client?.state).toBe('open');
  });

  it('[34-02-03 §5] `client.send()` of an extension reaches the session, the message as it is', () => {
    const client = new FakeKapsleClient();
    const host = createExtensionHost(() => client, {
      shell: new FakeShell(),
      languages: ['en'],
      log: new FakeLogger(),
    });

    host.client?.send(SET_LANG);

    expect(client.sent).toStrictEqual([SET_LANG]);
  });
});
