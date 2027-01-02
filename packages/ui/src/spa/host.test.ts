import type { LanguageTag } from '@kapsle/client';
import { FakeKapsleClient } from '@kapsle/client/testing';
import type { AppHost } from '@kapsle/ui-sdk';
import { describe, expect, it } from 'vitest';

import { appEntry, FakeShell, flush } from '../testing/spa-fixtures.js';
import { createAppHosts, createExtensionHost, type AppHosts } from './host.js';

const SOLAR = appEntry('acme.solar-board', 'multi');
const ROOF: AppHost['instance'] = { id: 'roof', label: 'Roof', config: { inverter: 'inv1' } };
const POWER = 'inv1:power';

interface World {
  readonly client: FakeKapsleClient;
  readonly shell: FakeShell;
  /** Every path of `navigate`. */
  readonly paths: string[];
  readonly hosts: AppHosts;
}

function world(languages: readonly LanguageTag[] = ['en']): World {
  const client = new FakeKapsleClient();
  const shell = new FakeShell();
  const paths: string[] = [];
  const hosts = createAppHosts({
    client,
    can: () => true,
    shell,
    navigate: (path) => {
      paths.push(path);
    },
    languages,
  });
  return { client, shell, paths, hosts };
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
    const { shell, hosts } = world(languages);
    const text = { en: 'Board', cs: 'Panel', de: 'Tafel' };

    expect(hosts.view(SOLAR, ROOF).host.t(text)).toBe(expected);
    expect(createExtensionHost(() => undefined, { shell, languages }).t(text)).toBe(expected);
  });
});

describe('createExtensionHost', () => {
  it('[34-02-03 §5] it has a client from the first server hello on', () => {
    const client = new FakeKapsleClient();
    const session: { client?: FakeKapsleClient } = {};
    const host = createExtensionHost(() => session.client, {
      shell: new FakeShell(),
      languages: ['en'],
    });
    expect(host.client).toBeUndefined();

    session.client = client;

    expect(host.client?.state).toBe('open');
  });
});
