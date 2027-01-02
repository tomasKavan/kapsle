import type { ClientConfig, ProofNeed, Value, WireProof } from '@kapsle/client';
import { FakeKapsleClient } from '@kapsle/client/testing';
import { FakeLogger } from '@kapsle/module-sdk/testing';
import type { InspectorAppModule, InspectorExtensionModule } from '@kapsle/ui-sdk';
import { describe, expect, it } from 'vitest';

import type { PluginConflict, PluginList } from '../plugin-list.js';
import {
  appEntry,
  deferred,
  FakeModules,
  FakeShell,
  flush,
  moduleUrl,
  pluginFor,
  pluginList,
} from '../testing/spa-fixtures.js';
import { startInspector, type Inspector } from './start.js';

const APPS = '$ext.inspector.shared.apps';
const SOLAR = appEntry('acme.solar-board', 'multi');
const METER = appEntry('acme.meter', 'single');
const LOGS = appEntry('logs', 'fixed');
const L10N = pluginFor('acme.l10n', { kind: 'inspector-extension', for: 'l10n' });
const AUTH = pluginFor('acme.auth', { kind: 'inspector-extension', for: 'auth' });
const ROOF: Value = { app: SOLAR.id, label: 'Roof', config: { inverter: 'inv1' } };

const NEED: ProofNeed = {
  address: 'ext1:1.ro.01',
  method: 'SET',
  kinds: ['pin'],
  nonce: 'n-1',
  exp: 1_800_000_000,
};
const PROOF: WireProof = { nonce: 'n-1', kind: 'pin', pin: '1234' };

/** The browser and the node around one page. */
class World {
  readonly files = new FakeModules();
  readonly shell = new FakeShell();
  readonly client = new FakeKapsleClient();
  readonly list: PluginList;
  /** What was done, in order. */
  readonly events: string[] = [];
  reloads = 0;
  #config: ClientConfig | undefined;

  constructor(list: PluginList) {
    this.list = list;
  }

  /** What the client was made with. */
  get config(): ClientConfig {
    if (this.#config === undefined) throw new Error('there is no client yet');
    return this.#config;
  }

  get isConnected(): boolean {
    return this.#config !== undefined;
  }

  /** An app whose `background` writes down that it runs, and its cleanup. */
  app(id: string): void {
    const module: InspectorAppModule = {
      routes: [],
      background: ({ instance }) => {
        this.events.push(`run ${instance.id}`);
        return () => {
          this.events.push(`clean ${instance.id}`);
        };
      },
    };
    this.files.exports(id, module);
  }

  extension(id: string, module: InspectorExtensionModule): void {
    this.files.exports(id, module);
  }

  start(): Promise<Inspector> {
    return startInspector({
      getJson: (url) => {
        this.events.push(`get ${url}`);
        return url === '/ui/plugins.json'
          ? Promise.resolve(this.list)
          : Promise.reject(new Error(`nothing at ${url}`));
      },
      importModule: (url) => {
        this.events.push(`import ${url}`);
        return this.files.importModule(url);
      },
      loadStyles: this.files.loadStyles,
      createClient: (cfg) => {
        this.events.push('connect');
        this.#config = cfg;
        return this.client;
      },
      socketUrl: 'ws://node.example/ws',
      version: '1.2.3',
      reload: () => {
        this.reloads += 1;
      },
      navigate: () => undefined,
      languages: ['en'],
      shell: this.shell,
      log: new FakeLogger(),
    });
  }

  /** {@link start}, and all that follows from it. */
  async started(): Promise<Inspector> {
    const inspector = await this.start();
    await flush();
    return inspector;
  }

  /** The node tells its `build`, as on each connection. */
  async tells(build: string): Promise<void> {
    this.config.onControl?.({ type: 'inspector', build });
    await flush();
  }
}

describe('startInspector: the order', () => {
  it('[34-02-03 §8] plugins.json, the extensions, the connection, the instances, then the backgrounds', async () => {
    const world = new World(pluginList([SOLAR, L10N]));
    world.extension(L10N.id, {});
    world.app(SOLAR.id);

    await world.started();
    // the instances have not come: no app is imported
    expect(world.events).toEqual([
      'get /ui/plugins.json',
      `import ${moduleUrl(L10N.id)}`,
      'connect',
    ]);

    world.client.push(APPS, { roof: ROOF });
    await flush();
    expect(world.events.slice(3)).toEqual([`import ${moduleUrl(SOLAR.id)}`, 'run roof']);
  });

  it('[34-02-03 §8] there is no connection before every extension is imported or has failed', async () => {
    const world = new World(pluginList([L10N, AUTH]));
    const [l10n, auth] = [deferred<unknown>(), deferred<unknown>()];
    world.files.answers(L10N.id, () => l10n.promise);
    world.files.answers(AUTH.id, () => auth.promise.then(() => Promise.reject(new Error('404'))));
    const starting = world.start();

    await flush();
    expect(world.isConnected).toBe(false);
    l10n.resolve({ default: {} });
    await flush();
    expect(world.isConnected).toBe(false);
    auth.resolve(undefined);
    await starting;

    expect(world.isConnected).toBe(true);
  });

  it('[34-02-03 §8] an app without an instance is not imported until it is opened', async () => {
    const world = new World(pluginList([SOLAR, METER]));
    world.app(SOLAR.id);
    world.app(METER.id);
    world.client.answer(APPS, 'get', { roof: ROOF });

    const { modules } = await world.started();
    expect(world.files.imported).toEqual([moduleUrl(SOLAR.id)]);

    await expect(modules.app(METER)).resolves.toMatchObject({ ok: true });
    expect(world.files.imported).toEqual([moduleUrl(SOLAR.id), moduleUrl(METER.id)]);
  });

  it('[34-02-03 §8] `shared.apps` is null: no instances, and the start goes on', async () => {
    const world = new World(pluginList([SOLAR, LOGS]));
    world.app(SOLAR.id);
    world.app(LOGS.id);

    const { instances } = await world.started();
    expect(instances.value).toBeUndefined();

    world.client.push(APPS, null);
    await flush();
    expect(instances.value).toEqual({});
    expect(world.events).toContain('run logs');
    expect(world.events).not.toContain('run roof');
  });

  it('[34-02-03 §8] the instances follow `shared.apps`, and their backgrounds with them', async () => {
    const world = new World(pluginList([SOLAR]));
    world.app(SOLAR.id);
    world.client.answer(APPS, 'get', { roof: ROOF });
    const { instances } = await world.started();
    expect(instances.value).toEqual({ roof: ROOF });

    world.client.push(APPS, { yard: ROOF });
    await flush();

    expect(instances.value).toEqual({ yard: ROOF });
    const ran = world.events.filter((event) => /^(run|clean) /.test(event));
    expect(ran.toSorted()).toEqual(['clean roof', 'run roof', 'run yard']);
  });
});

describe('startInspector: the connection', () => {
  it('[34 §3] the client has the address of the node and the reconnect times', async () => {
    const world = new World(pluginList([]));

    await world.started();

    expect(world.config).toMatchObject({
      url: 'ws://node.example/ws',
      reconnect: { minMs: 1000, maxMs: 30_000 },
    });
  });

  it('[34 §3] the hello has the version of the Inspector and the keys of each extension', async () => {
    const world = new World(pluginList([L10N, AUTH]));
    world.extension(L10N.id, {
      hello: (out) => {
        out['lang'] = 'cs';
      },
    });
    world.extension(AUTH.id, {
      hello: (out) => {
        out['auth'] = { device: 'wall' };
      },
    });

    await world.started();

    expect(world.config.hello?.()).toEqual({
      client: 'inspector/1.2.3',
      lang: 'cs',
      auth: { device: 'wall' },
    });
  });

  it('[34-02-03 §4] `onControl` and `onClose` reach every extension, with a host', async () => {
    const world = new World(pluginList([L10N, AUTH]));
    const heard: unknown[] = [];
    for (const { id } of [L10N, AUTH]) {
      world.extension(id, {
        onControl: (msg, host) => {
          heard.push([id, msg, host.t({ en: 'Hi' })]);
        },
        onClose: (code, host) => {
          heard.push([id, code, host.t({ en: 'Hi' })]);
        },
      });
    }
    await world.started();

    world.config.onControl?.({ type: 'auth_ok', user: 'jan' });
    world.config.onClose?.(4401);

    expect(heard).toEqual([
      [L10N.id, { type: 'auth_ok', user: 'jan' }, 'Hi'],
      [AUTH.id, { type: 'auth_ok', user: 'jan' }, 'Hi'],
      [L10N.id, 4401, 'Hi'],
      [AUTH.id, 4401, 'Hi'],
    ]);
  });

  it('[34-02-03 §4] the extension with a `proof` answers for it', async () => {
    const world = new World(pluginList([L10N, AUTH]));
    const asked: ProofNeed[] = [];
    world.extension(L10N.id, {});
    world.extension(AUTH.id, {
      proof: (need) => {
        asked.push(need);
        return Promise.resolve(PROOF);
      },
    });
    await world.started();

    await expect(world.config.proof?.(NEED)).resolves.toEqual(PROOF);
    expect(asked).toEqual([NEED]);
  });

  it('[34 §3] after a reconnect the backgrounds do not run a second time', async () => {
    const world = new World(pluginList([SOLAR]));
    world.app(SOLAR.id);
    world.client.answer(APPS, 'get', { roof: ROOF });
    await world.started();

    world.client.drop();
    await flush();
    world.client.restore();
    await flush();

    expect(world.events.filter((event) => event.endsWith(' roof'))).toEqual(['run roof']);
  });

  it('[34-02-03 §4] `stop` cleans up the backgrounds and closes the session', async () => {
    const world = new World(pluginList([SOLAR]));
    world.app(SOLAR.id);
    world.client.answer(APPS, 'get', { roof: ROOF });
    const inspector = await world.started();

    inspector.stop();

    expect(world.events.at(-1)).toBe('clean roof');
    expect(world.client.state).toBe('closed');
  });
});

describe('startInspector: a background that fails', () => {
  it('[34-02-03 §11] one that sets a label without `en` gives one notification, and the item keeps its label', async () => {
    const world = new World(pluginList([SOLAR]));
    const module: InspectorAppModule = {
      routes: [],
      background: ({ menu }) => {
        menu.setLabel({ en: 'Roof 4 kW' });
        menu.setLabel({ cs: 'Střecha' });
      },
    };
    world.files.exports(SOLAR.id, module);
    world.client.answer(APPS, 'get', { roof: ROOF });

    await world.started();

    const shown = world.shell.shown.notifications.map(({ spec }) => JSON.stringify(spec));
    expect(shown).toEqual([expect.stringContaining('menu.setLabel')]);
    expect(world.shell.menuLabels.map(({ text }) => text)).toEqual([{ en: 'Roof 4 kW' }]);
  });
});

describe('startInspector: an extension that fails', () => {
  const FAILURES: readonly [string, (world: World) => void][] = [
    [
      'does not import',
      ({ files }) => {
        files.answers(AUTH.id, () => Promise.reject(new Error('404')));
      },
    ],
    [
      'has a wrong shape',
      ({ files }) => {
        files.exports(AUTH.id, { hello: 'hello' });
      },
    ],
    [
      'has a setting whose label has no `en`',
      ({ files }) => {
        const type = { type: 'primitive', format: 'string' };
        const label = { cs: 'Jazyk' };
        const setting = { key: 'lang', label, type, default: 'cs', apply: () => undefined };
        files.exports(AUTH.id, { slots: { settings: [setting] } });
      },
    ],
    [
      'throws in `hello`',
      (world) => {
        world.extension(AUTH.id, {
          hello: (out) => {
            out['auth'] = 'half';
            throw new Error('no device');
          },
        });
      },
    ],
  ];

  it.each(FAILURES)(
    '[34-02-03 §11] one that %s gives one notice, and the hello goes on without it',
    async (_name, breakAuth) => {
      const world = new World(pluginList([AUTH, L10N]));
      breakAuth(world);
      world.extension(L10N.id, {
        hello: (out) => {
          out['lang'] = 'cs';
        },
      });

      await world.started();
      const hello = world.config.hello?.();

      expect(hello).toEqual({ client: 'inspector/1.2.3', lang: 'cs' });
      expect(world.shell.shown.notifications).toHaveLength(1);
    },
  );
});

describe('startInspector: conflicts', () => {
  /** The package name holds the id, so a notice that names either one names the plugin. */
  const conflict = (id: string, target: Parameters<typeof pluginFor>[1]): PluginConflict => ({
    id,
    package: `@acme/${id}`,
    ...target,
  });
  const notices = (world: World): readonly string[] =>
    world.shell.shown.notifications.map(({ spec }) => JSON.stringify(spec));

  it('[34-02-03 §12] one notice per target, naming each plugin that is not used', async () => {
    const dali = { kind: 'inspector-driver', for: 'dali' } as const;
    const world = new World(
      pluginList(
        [],
        [
          conflict('acme.dali-view', dali),
          conflict('beta.lights', dali),
          conflict('acme.login', { kind: 'inspector-extension', for: 'auth' }),
        ],
      ),
    );

    await world.started();

    const shown = notices(world);
    expect(shown).toHaveLength(2);
    const ofDali = shown.filter((text) => text.includes('acme.dali-view'));
    expect(ofDali).toEqual([expect.stringContaining('beta.lights')]);
    const ofAuth = shown.filter((text) => text.includes('acme.login'));
    expect(ofAuth).toHaveLength(1);
    expect(ofAuth).not.toEqual(ofDali);
  });

  it('[34-02-03 §7] the same `for` with two `forKind`s is two targets', async () => {
    const world = new World(
      pluginList(
        [],
        [
          conflict('acme.driver-form', {
            kind: 'inspector-config',
            for: 'auth',
            forKind: 'driver',
          }),
          conflict('acme.extension-form', {
            kind: 'inspector-config',
            for: 'auth',
            forKind: 'ws-extension',
          }),
        ],
      ),
    );

    await world.started();

    expect(notices(world)).toHaveLength(2);
  });

  it('[34-02-03 §7] without conflicts there is no notice', async () => {
    const world = new World(pluginList([L10N]));
    world.extension(L10N.id, {});

    await world.started();

    expect(notices(world)).toEqual([]);
  });
});

describe('startInspector: the build', () => {
  it('[34-02-03 §12] another `build` reloads the page, on the first connection too', async () => {
    const world = new World(pluginList([]));
    await world.started();

    await world.tells('build-2');

    expect(world.reloads).toBe(1);
  });

  it('[34-02-03 §12] another `build` after a reconnect reloads the page', async () => {
    const world = new World(pluginList([]));
    await world.started();
    await world.tells('build-1');
    world.client.drop();
    world.client.restore();
    expect(world.reloads).toBe(0);

    await world.tells('build-2');

    expect(world.reloads).toBe(1);
  });

  it('[34-02-03 §12] the same `build`, or the message of another extension, does not reload', async () => {
    const world = new World(pluginList([]));
    await world.started();

    await world.tells('build-1');
    world.config.onControl?.({ type: 'auth_ok', build: 'build-2' });
    await flush();

    expect(world.reloads).toBe(0);
  });
});
