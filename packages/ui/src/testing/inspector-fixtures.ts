/**
 * The `inspector` extension over a `FakePluginRegistry`, with fixture packages in a temp directory
 * (34-02-03 §12). Its own package there holds a small fixture SPA, so no build is needed.
 */
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';

import {
  apiId,
  createKit,
  driverId,
  millis,
  type PluginMeta,
  type Value,
} from '@kapsle/module-sdk';
import {
  FakeClock,
  FakeKv,
  FakeLogger,
  FakeMessaging,
  FakePluginRegistry,
} from '@kapsle/module-sdk/testing';
import type {
  InspectorAppDescriptor,
  InspectorConfigDescriptor,
  InspectorPluginDescriptor,
} from '@kapsle/ui-sdk/descriptor';
import {
  createExtensionContexts,
  createSessionHost,
  wsExtensionKind,
  type HostedExtension,
  type HttpRoute,
  type SessionHost,
  type WsExtension,
  type WsExtensionDescriptor,
} from '@kapsle/ws-kit';
import { FakeWireClient } from '@kapsle/ws-kit/testing';
import { z } from 'zod';

import type { InspectorConfig } from '../inspector-config.js';
import { inspectorPlugin } from '../inspector-plugin.js';
import type { PluginEntry, PluginList } from '../plugin-list.js';

type Files = Readonly<Record<string, string>>;

/** One fixture package with one plugin. */
export interface PluginFixture {
  readonly kind: PluginEntry['kind'];
  readonly id: string;
  /** Its members beside the default `meta` and `module`. */
  readonly descriptor?: Partial<
    InspectorPluginDescriptor | InspectorConfigDescriptor | InspectorAppDescriptor
  >;
  /** `@acme/<id>` by default. */
  readonly package?: string;
  /** `1.4.0` by default. */
  readonly version?: string;
  /** The `node_modules` it is in; `user` by default. `builtin` is the one of `@kapsle/ui`. */
  readonly root?: 'builtin' | 'system' | 'user';
  /** By path in the package; {@link FILES} by default. */
  readonly files?: Files;
  /** `resolve` rejects. */
  readonly fails?: true;
}

export const META: PluginMeta = { label: { en: 'Solar', cs: 'Solární' } };
export const MODULE = './dist/inspector/entry.js';

/** What a package holds: the descriptor's module, and the served directory with a chunk. */
export const FILES: Files = {
  'dist/plugin.js': 'export const plugin = 1;',
  'dist/inspector/entry.js': "export default () => import('./chunk-a1.js');",
  'dist/inspector/chunk-a1.js': 'export default 1;',
  'dist/inspector/entry.css': '.solar { color: red }',
};

const SPA: Files = {
  'dist/spa/index.html': '<!doctype html><title>Fixture</title>',
  'dist/spa-build.json': '{"importMapHash":"sha256-fixture"}',
};

async function writeFiles(root: string, files: Files): Promise<void> {
  await mkdir(root, { recursive: true });
  for (const [path, content] of Object.entries(files)) {
    const file = join(root, path);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, content);
  }
}

const listSchema = z.object({
  build: z.string().min(1),
  plugins: z.array(z.unknown()),
  conflicts: z.array(z.unknown()),
});
const pluginList = z.custom<PluginList>((value) => listSchema.safeParse(value).success);

/** The route the listener would choose: an exact path, then the longest pattern (33 §8). */
function routeFor(routes: readonly HttpRoute[], path: string): HttpRoute | undefined {
  const gets = routes.filter(({ method }) => method === 'GET');
  return (
    gets.find((route) => route.path === path) ??
    gets
      .filter((route) => route.path.endsWith('*') && path.startsWith(route.path.slice(0, -1)))
      .sort((a, b) => b.path.length - a.path.length)[0]
  );
}

export interface InspectorFixture {
  readonly extension: WsExtension;
  readonly registry: FakePluginRegistry;
  readonly log: FakeLogger;
  /** Holds the api's namespace. */
  readonly kv: FakeKv;
  get(path: string): Promise<Response>;
  /** The body of `/ui/plugins.json`. */
  list(): Promise<PluginList>;
  /**
   * A new client of the one host, that has sent its hello, after the host settled.
   *
   * @param auth what an extension before `inspector` leaves in `session.state.auth`; absent: nothing
   */
  connect(auth?: Value): Promise<FakeWireClient>;
  /** Lets everything queued run; no time passes. */
  settle(): Promise<void>;
  readonly remove: () => Promise<void>;
}

/** Stands in for the `auth` extension: the `auth` of the hello becomes `state.auth` (30 §9.1). */
const fakeAuth: HostedExtension = {
  id: 'auth',
  extension: {
    onConnection: ({ hello, state }) => {
      if (hello['auth'] !== undefined) state['auth'] = hello['auth'];
      return Promise.resolve();
    },
  },
};

/**
 * The extension as an api creates it, not configured.
 *
 * @param stored what is in the api's `kv` namespace
 * @param extensions the ids in the api's list; by default the two its host has
 */
export async function createInspectorFixture(
  plugins: readonly PluginFixture[],
  stored: Readonly<Record<string, Value>> = {},
  extensions: readonly string[] = [fakeAuth.id, 'inspector'],
): Promise<InspectorFixture> {
  const dir = await mkdtemp(join(tmpdir(), 'kapsle-inspector-'));
  const remove = (): Promise<void> => rm(dir, { recursive: true, force: true });
  try {
    return { ...(await build(dir, plugins, new FakeKv(stored), extensions)), remove };
  } catch (error) {
    await remove();
    throw error;
  }
}

async function build(
  dir: string,
  plugins: readonly PluginFixture[],
  kv: FakeKv,
  extensions: readonly string[],
): Promise<Omit<InspectorFixture, 'remove'>> {
  const rootOf = (root: string, name: string): string => join(dir, root, 'node_modules', name);
  const registry = new FakePluginRegistry();
  const descriptor: WsExtensionDescriptor<InspectorConfig> = await inspectorPlugin(
    createKit('ws-extension', { definition: wsExtensionKind, plugins: registry }),
  );
  const own = rootOf('builtin', '@kapsle/ui');
  await writeFiles(own, SPA);
  registry.add('ws-extension', 'inspector', descriptor, {
    package: '@kapsle/ui',
    version: '1.0.0',
    root: own,
    forms: {},
  });
  for (const plugin of plugins) await addPlugin(registry, plugin, rootOf);

  const clock = new FakeClock();
  const log = new FakeLogger();
  const messaging = new FakeMessaging(clock);
  messaging.peer(driverId('kv'), { onRequest: (req) => kv.onRequest(req) });
  const contexts = createExtensionContexts({
    apiId: apiId('ws'),
    publicUrl: 'http://node.example:8401',
    extensions,
    messaging,
    plugins: registry,
    clock,
    log,
  });
  const hosted = contexts.create('inspector', descriptor, {});
  const { extension } = hosted;

  const get = async (path: string): Promise<Response> => {
    const route = routeFor(extension.httpRoutes?.() ?? [], path);
    if (route === undefined) throw new Error(`no route for ${path}`);
    return route.handle(new Request(`http://node.example:8401${path}`), { ip: '127.0.0.1' });
  };
  const settle = (): Promise<void> => clock.advance(millis(0));
  let host: SessionHost | undefined;
  const connect = async (auth?: Value): Promise<FakeWireClient> => {
    host ??= createSessionHost({
      apiId: apiId('ws'),
      kapsleVersion: '1.2.3',
      messaging,
      extensions: [fakeAuth, hosted],
      contexts,
      clock,
      log,
    });
    const client = new FakeWireClient(host);
    client.hello(auth === undefined ? {} : { auth });
    await settle();
    return client;
  };
  const list = async (): Promise<PluginList> =>
    pluginList.parse(await (await get('/ui/plugins.json')).json());
  return { extension, registry, log, kv, get, list, connect, settle };
}

async function addPlugin(
  registry: FakePluginRegistry,
  plugin: PluginFixture,
  rootOf: (root: string, name: string) => string,
): Promise<void> {
  const { kind, id, descriptor = {}, version = '1.4.0', files = FILES } = plugin;
  const name = plugin.package ?? `@acme/${id}`;
  const root = rootOf(plugin.root ?? 'user', name);
  await writeFiles(root, files);
  if (plugin.fails === true) {
    registry.addFailing(kind, id, new Error(`${id} is broken`));
    return;
  }
  const config = 'app' in descriptor ? descriptor.app.config : undefined;
  registry.add(
    kind,
    id,
    { meta: META, module: MODULE, ...descriptor },
    { package: name, version, root, forms: config === undefined ? {} : { config: config.schema } },
  );
}
