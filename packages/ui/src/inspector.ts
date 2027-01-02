import { readFile } from 'node:fs/promises';

import type { ExtensionContext, HttpRoute, WsExtension } from '@kapsle/ws-kit';

import { choosePlugins } from './choose-plugins.js';
import { createClientData } from './client-data.js';
import { contentType } from './content-type.js';
import type { InspectorControl } from './inspector-control.js';
import { loadPlugins, type LoadedPlugin } from './load-plugins.js';
import { findPluginFiles } from './plugin-files.js';
import type { ListedApp, PluginEntry, PluginList } from './plugin-list.js';
import { shortHash } from './short-hash.js';
import { findSpaFiles, type SpaFiles } from './spa-files.js';

/** A year, the longest a cache is asked to keep a file (RFC 2616 §14.21). */
const IMMUTABLE = 'public, max-age=31536000, immutable';
/** Kept only to be checked with us before each use. */
const NOT_CACHED = 'no-cache';

/** What `configure` found. */
interface Served {
  readonly list: PluginList;
  /** The apps in `list`, by id. */
  readonly apps: ReadonlyMap<string, ListedApp>;
  readonly spa: SpaFiles;
  /** URL path → the file, of the plugins. */
  readonly pluginFiles: ReadonlyMap<string, string>;
}

/** The path of a request without its percent-encoding; `undefined` when that is broken. */
function pathOf(req: Request): string | undefined {
  try {
    return decodeURIComponent(new URL(req.url).pathname);
  } catch {
    return undefined;
  }
}

/** An `inspector-extension` needs its ws-extension in the api (34-02-03 §7). */
function hasItsExtension({ subject }: LoadedPlugin, extensions: readonly string[]): boolean {
  return subject.kind !== 'inspector-extension' || extensions.includes(subject.for);
}

/**
 * The `inspector` extension: serves the SPA and its plugins, and answers the client data (34 §2).
 *
 * Its own package is where `ctx.plugins` locates `ws-extension` `inspector`. There it reads the
 * built SPA, `dist/spa/` and `dist/spa-build.json`, and the packages beside it are the built-in
 * ones (34-02-03 §7).
 */
export function createInspector(ctx: ExtensionContext): WsExtension {
  const { plugins, log } = ctx;
  let configured: Served | undefined;
  const served = (): Served => {
    if (configured === undefined) throw new Error('the inspector extension is not configured');
    return configured;
  };

  const answer = (
    body: string | Uint8Array<ArrayBuffer> | null,
    headers: Readonly<Record<string, string>>,
    status = 200,
  ): Response =>
    new Response(body, {
      status,
      headers: { ...headers, 'content-security-policy': served().spa.policy },
    });
  const fileAnswer = async (file: string, cache: string): Promise<Response> =>
    answer(await readFile(file), { 'content-type': contentType(file), 'cache-control': cache });

  const routes: readonly HttpRoute[] = [
    {
      method: 'GET',
      path: '/',
      handle: () =>
        Promise.resolve(new Response(null, { status: 302, headers: { location: '/ui/' } })),
    },
    {
      method: 'GET',
      path: '/ui/plugins.json',
      handle: () =>
        Promise.resolve(
          answer(JSON.stringify(served().list), {
            'content-type': 'application/json',
            'cache-control': NOT_CACHED,
          }),
        ),
    },
    {
      method: 'GET',
      path: '/ui/plugins/*',
      handle: async (req) => {
        const file = served().pluginFiles.get(pathOf(req) ?? '');
        return file === undefined
          ? answer(null, { 'cache-control': NOT_CACHED }, 404)
          : fileAnswer(file, IMMUTABLE);
      },
    },
    {
      method: 'GET',
      path: '/ui/*',
      handle: (req) => {
        const { spa } = served();
        const asset = spa.assets.get(pathOf(req) ?? '');
        return asset === undefined
          ? fileAnswer(spa.page, NOT_CACHED)
          : fileAnswer(asset, IMMUTABLE);
      },
    },
  ];

  return {
    ...createClientData({
      kv: ctx.kv,
      publish: (address, value, to) => {
        ctx.publish(address, value, to);
      },
      apps: () => served().apps,
    }),
    async configure() {
      const own = plugins.locate('ws-extension', 'inspector');
      const spa = await findSpaFiles(own.root);
      // before the targets are compared: one that is left out is no conflict
      const usable = (await loadPlugins(plugins, log)).filter((plugin) =>
        hasItsExtension(plugin, ctx.api.extensions),
      );
      const { used, conflicts } = choosePlugins(usable, own, log);
      const { files, urlOf } = await findPluginFiles(used, log);
      const entries = used.map((plugin): PluginEntry => {
        const { id, package: name, version, meta, module, styles, subject } = plugin;
        return {
          id,
          package: name,
          version,
          meta,
          module: urlOf(plugin, module),
          ...(styles === undefined ? {} : { styles: styles.map((file) => urlOf(plugin, file)) }),
          ...subject,
        };
      });
      const list = { build: shortHash([entries, conflicts]), plugins: entries, conflicts };
      const apps = new Map(
        used.flatMap(({ id, subject }) =>
          subject.kind === 'inspector-app' ? [[id, subject.app] as const] : [],
        ),
      );
      configured = { list, apps, spa, pluginFiles: files };
    },
    onConnection(session) {
      const control: InspectorControl = { type: 'inspector', build: served().list.build };
      session.send(control);
      return Promise.resolve();
    },
    httpRoutes: () => routes,
  };
}
