/**
 * The api `ws` with the real `inspector` extension and the built SPA, over a real registry of
 * fixture packages (34-02-03 §7). Needs `npm run build`.
 */
import { mkdir, symlink, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assembleManifest, createPluginRegistry, type PluginRegistry } from '@kapsle/module-sdk';
import { ws } from '@kapsle/ws-kit';
import { z } from 'zod';

import type { E2eContext } from './context.js';
import { createWsApi, type WsApi } from './ws-api.js';
import { startDriver } from './ws-driver.js';
import { freePort, http, type HttpAnswer } from './ws.js';

/** A package with one plugin. */
export interface InspectorPackage {
  readonly name: string;
  /** `1.4.0` by default. */
  readonly version?: string;
  /** In the `node_modules` of `@kapsle/ui`; a user's package by default. */
  readonly builtin?: true;
  readonly kind: string;
  /** A user's package claims its namespace, so no two of them may share one (04 §4). */
  readonly id: string;
  /** JavaScript: the factory the module `dist/plugin.js` exports. */
  readonly factory: string;
  /** By path in the package, beside `package.json` and `dist/plugin.js`. */
  readonly files?: Readonly<Record<string, string | Uint8Array>>;
}

const PACKAGES = fileURLToPath(new URL('../../../packages/', import.meta.url));
/** `ui`, and the packages that define the kinds its manifest needs. */
const HOST = ['module-sdk', 'ws-kit', 'ui'];

async function writePackage(root: string, pkg: InspectorPackage): Promise<void> {
  const { name, version = '1.4.0', kind, id, factory, files = {} } = pkg;
  const json = {
    name,
    version,
    type: 'module',
    kapsle: {
      manifest: 2,
      ...(pkg.builtin === true ? {} : { namespaces: [id.split('.')[0]] }),
      contributes: [{ kind, id, path: './dist/plugin.js' }],
    },
  };
  const all = {
    'package.json': JSON.stringify(json),
    'dist/plugin.js': `export default ${factory};\n`,
    ...files,
  };
  for (const [file, content] of Object.entries(all)) {
    const at = path.join(root, name, file);
    await mkdir(path.dirname(at), { recursive: true });
    await writeFile(at, content);
  }
}

async function registryOf(
  dir: string,
  packages: readonly InspectorPackage[],
): Promise<PluginRegistry> {
  const builtin = path.join(dir, 'kapsle', 'node_modules');
  const user = path.join(dir, 'user', 'node_modules');
  await mkdir(path.join(builtin, '@kapsle'), { recursive: true });
  for (const name of HOST) {
    await symlink(path.join(PACKAGES, name), path.join(builtin, '@kapsle', name));
  }
  for (const pkg of packages) await writePackage(pkg.builtin === true ? builtin : user, pkg);
  const assembly = await assembleManifest({
    roots: [
      { source: 'builtin', path: builtin },
      { source: 'user', path: user },
    ],
    disabled: [],
    kapsleVersion: '1.0.0',
  });
  const inactive = assembly.packages.filter(({ status }) => status !== 'active');
  if (inactive.length > 0) throw new Error(`bad fixture: ${JSON.stringify(inactive)}`);
  return createPluginRegistry(assembly.manifest, { driver: {}, api: { ws } });
}

/** `/ui/plugins.json`, as far as the tests read it. */
export interface ServedList {
  readonly build: string;
  readonly plugins: readonly {
    readonly id: string;
    readonly module: string;
    readonly styles?: readonly string[] | undefined;
  }[];
}

const pluginList: z.ZodType<ServedList> = z.looseObject({
  build: z.string(),
  plugins: z.array(
    z.looseObject({
      id: z.string(),
      module: z.string(),
      styles: z.array(z.string()).optional(),
    }),
  ),
});

export interface InspectorNode {
  readonly port: number;
  get(path: string): Promise<HttpAnswer>;
  /** As `get`, with the bytes of the body. */
  bytes(path: string): Promise<Buffer>;
  list(): Promise<ServedList>;
}

/** The api on `port`, not started. `name` tells the nodes of one test apart. */
export async function createInspectorApi(
  ctx: E2eContext,
  name: string,
  port: number,
  packages: readonly InspectorPackage[],
): Promise<WsApi> {
  const runtimeDir = path.join(ctx.env.KAPSLE_RUNTIME_DIR, name);
  await mkdir(runtimeDir, { mode: 0o700 });
  const plugins = await registryOf(path.join(ctx.dir, name), packages);
  await startDriver(runtimeDir);
  return createWsApi({
    runtimeDir,
    plugins,
    config: { listen: { host: '127.0.0.1', port }, extensions: [{ use: 'inspector' }] },
  });
}

/** {@link createInspectorApi} on a free port, started. */
export async function startInspectorNode(
  ctx: E2eContext,
  name: string,
  packages: readonly InspectorPackage[] = [],
): Promise<InspectorNode> {
  const port = await freePort();
  await (await createInspectorApi(ctx, name, port, packages)).start();
  const get = (at: string): Promise<HttpAnswer> => http({ port, path: at });
  return {
    port,
    get,
    bytes: async (at) => {
      const answer = await fetch(`http://127.0.0.1:${String(port)}${at}`);
      return Buffer.from(await answer.arrayBuffer());
    },
    list: async () => pluginList.parse(JSON.parse((await get('/ui/plugins.json')).body)),
  };
}
