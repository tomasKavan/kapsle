import { createHash } from 'node:crypto';

import { expect } from 'vitest';
import { z } from 'zod';

import { e2e, makeConfig } from '../harness/define.js';
import {
  createInspectorApi,
  startInspectorNode,
  type InspectorNode,
  type InspectorPackage,
} from '../harness/inspector-node.js';
import { givenByOs } from '../harness/os-ports.js';
import { client, freePort } from '../harness/ws.js';

const config = makeConfig({
  id: 'inspector',
  title: 'the `inspector` extension over HTTP',
  description: 'api-ws with the built SPA and fixture plugin packages (34 §2, 34-02-03 §7)',
});

const ENTRY = "export default () => import('./chunk-a1.js');\n";
const CHUNK = 'export default 1;\n';
const CSS = '.solar { color: red }\n';
const DARK = '.dark { color: blue }\n';
const SVG = '<svg xmlns="http://www.w3.org/2000/svg"/>\n';
/** The PNG signature: not valid UTF-8, so a body that went through a string differs. */
const PNG = Uint8Array.of(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

const FILES = {
  'dist/inspector/entry.js': ENTRY,
  'dist/inspector/chunk-a1.js': CHUNK,
  'dist/inspector/entry.css': CSS,
  'dist/inspector/panel.svg': SVG,
  'dist/inspector/photo.png': PNG,
  'dist/theme/dark.css': DARK,
  'dist/secret.js': 'export const secret = 1;\n',
};

const SOLAR: InspectorPackage = {
  name: '@acme/kapsle-solar',
  kind: 'inspector-driver',
  id: 'acme.solar',
  factory: `() => ({
    meta: { label: { en: 'Solar' } },
    for: 'acme.inverter',
    module: './dist/inspector/entry.js',
    styles: ['./dist/inspector/entry.css', './dist/theme/dark.css'],
  })`,
  files: FILES,
};

const builtinView = (id: string): InspectorPackage => ({
  name: `@kapsle/${id}`,
  builtin: true,
  kind: 'inspector-driver',
  id,
  factory: `() => ({ meta: { label: { en: 'View' } }, for: 'dali', module: './dist/inspector/entry.js' })`,
  files: FILES,
});

const MODULE_PATH = 'dist/inspector/entry.js';

/** The URL of the package's root; ends with a slash. */
async function baseOf(node: InspectorNode, id = SOLAR.id): Promise<string> {
  const url = (await node.list()).plugins.find((plugin) => plugin.id === id)?.module ?? '';
  expect(url).toMatch(/^\/ui\/plugins\/.+\/dist\/inspector\/entry\.js$/);
  return url.slice(0, -MODULE_PATH.length);
}

const IMPORT_MAP = /<script type="importmap">(.*?)<\/script>/s;
const importMap = z.object({ imports: z.record(z.string(), z.string()) });

/** The text of the import map in the page. */
function importMapOf(html: string): string {
  const text = IMPORT_MAP.exec(html)?.[1];
  if (text === undefined) throw new Error('the page has no import map');
  return text;
}

/** Each file of the SPA the page names, its import map too. */
function filesOf(html: string): readonly string[] {
  const named = [...html.matchAll(/(?:src|href)="(\/ui\/[^"]+)"/g)].map(([, url = '']) => url);
  const { imports } = importMap.parse(JSON.parse(importMapOf(html)));
  return [...new Set([...named, ...Object.values(imports)])];
}

const SCRIPT = /^(text|application)\/javascript\b/;
const IMMUTABLE = /(?=.*\bimmutable\b)(?=.*\bmax-age=[1-9])/;
const NOT_CACHED = /\b(no-store|no-cache|max-age=0)\b/;

e2e(config, (test) => {
  test('[basics/03 §2.3] the port of the node is none the OS gives to others', async ({ ctx }) => {
    const { port } = await startInspectorNode(ctx, 'a');

    expect(await givenByOs([port])).toEqual([]);
  });

  test('[34 §2] `/` is 302 to `/ui/`', async ({ ctx }) => {
    const node = await startInspectorNode(ctx, 'a');

    const answer = await node.get('/');

    expect(answer.status).toBe(302);
    expect(answer.headers.location).toBe('/ui/');
  });

  test('[34-02-03 §7] `/ui/` is the built page, and every file it names is there', async ({
    ctx,
  }) => {
    const node = await startInspectorNode(ctx, 'a');

    const page = await node.get('/ui/');

    expect(page.status).toBe(200);
    expect(page.headers['content-type']).toMatch(/^text\/html\b/);
    const files = filesOf(page.body);
    // the script and the style sheet of the SPA, and the five shared libraries (34-02-03 §6.2)
    expect(files.length).toBeGreaterThanOrEqual(7);
    for (const file of files) {
      const { status, headers } = await node.get(file);
      expect(status, file).toBe(200);
      expect(headers['content-type'], file).toMatch(
        file.endsWith('.css') ? /^text\/css\b/ : SCRIPT,
      );
    }
  });

  test('[34-02-03 §12] any other path under `/ui/` answers the page', async ({ ctx }) => {
    const node = await startInspectorNode(ctx, 'a');
    const page = await node.get('/ui/');
    expect(page.body).toContain('<div id="app">');

    for (const path of [
      '/ui/apps/drivers/ext1/',
      '/ui/apps/acme.solar-board/roof/history?tab=1',
      '/ui/assets/missing-a1b2.js',
      '/ui/assets/',
    ]) {
      const { status, headers, body } = await node.get(path);
      expect(status, path).toBe(200);
      expect(headers['content-type'], path).toMatch(/^text\/html\b/);
      expect(body, path).toBe(page.body);
    }
  });

  test('[34-02-03 §7] the files of a plugin have their bytes and a content type', async ({
    ctx,
  }) => {
    const node = await startInspectorNode(ctx, 'a', [SOLAR]);
    const base = await baseOf(node);
    const { plugins } = await node.list();
    expect(plugins[0]?.styles).toEqual([
      `${base}dist/inspector/entry.css`,
      `${base}dist/theme/dark.css`,
    ]);

    const expected: readonly (readonly [string, string | Uint8Array, RegExp])[] = [
      [MODULE_PATH, ENTRY, SCRIPT],
      ['dist/inspector/chunk-a1.js', CHUNK, SCRIPT],
      ['dist/inspector/entry.css', CSS, /^text\/css\b/],
      ['dist/theme/dark.css', DARK, /^text\/css\b/],
      ['dist/inspector/panel.svg', SVG, /^image\/svg\+xml\b/],
      ['dist/inspector/photo.png', PNG, /^image\/png\b/],
    ];
    for (const [file, content, type] of expected) {
      const { status, headers } = await node.get(base + file);
      expect(status, file).toBe(200);
      expect(headers['content-type'], file).toMatch(type);
      expect(await node.bytes(base + file), file).toEqual(Buffer.from(content));
    }
  });

  test('[34-02-03 §12] a file outside the directories of `module` and `styles` is 404', async ({
    ctx,
  }) => {
    const node = await startInspectorNode(ctx, 'a', [SOLAR]);
    const base = await baseOf(node);
    await expect(node.get(base + MODULE_PATH)).resolves.toMatchObject({ status: 200 });

    for (const file of ['package.json', 'dist/plugin.js', 'dist/secret.js']) {
      expect((await node.get(base + file)).status, file).toBe(404);
    }
  });

  test('[34-02-03 §7] a path that climbs out is 404 or the page, never the file', async ({
    ctx,
  }) => {
    const node = await startInspectorNode(ctx, 'a', [SOLAR]);
    const base = await baseOf(node);
    await expect(node.get(base + MODULE_PATH)).resolves.toMatchObject({ status: 200 });

    for (const up of ['../', '%2e%2e/', '..%2f', '%2e%2e%2f', '..%5c']) {
      const at = `${base}dist/inspector/${up}secret.js`;
      expect((await node.get(at)).status, at).toBe(404);
    }
    for (const at of [
      '/ui/../spa-build.json',
      '/ui/%2e%2e/spa-build.json',
      '/ui/..%2fspa-build.json',
      '/ui/%2e%2e%2fspa-build.json',
      '/ui/assets/..%2f..%2fspa-build.json',
      '/ui/spa-build.json',
    ]) {
      expect((await node.get(at)).body, at).not.toContain('importMapHash');
    }
    expect((await node.get('/ui/..%2f..%2fpackage.json')).body).not.toContain('@kapsle/ui"');
  });

  test('[34-02-03 §7] any other path under `/ui/plugins/` is 404', async ({ ctx }) => {
    const node = await startInspectorNode(ctx, 'a', [SOLAR]);
    const base = await baseOf(node);

    for (const path of [
      '/ui/plugins/',
      '/ui/plugins/@acme/other@1.4.0-abc/dist/inspector/entry.js',
      base,
      `${base}dist/inspector`,
      `${base}dist/inspector/`,
      `${base}dist/inspector/missing.js`,
      `${base}dist/inspector/%zz.js`,
      `${base}dist/inspector/%00.js`,
    ]) {
      expect((await node.get(path)).status, path).toBe(404);
    }
  });

  test('[34-02-03 §12] the URL changes with the version and the content; an old one is 404', async ({
    ctx,
  }) => {
    const old = await startInspectorNode(ctx, 'a', [SOLAR]);
    const newer = await startInspectorNode(ctx, 'b', [{ ...SOLAR, version: '1.5.0' }]);
    const files = { ...FILES, 'dist/inspector/chunk-a1.js': 'export default 2;\n' };
    const changed = await startInspectorNode(ctx, 'c', [{ ...SOLAR, files }]);

    const base = await baseOf(old);
    expect(base).toMatch(/^\/ui\/plugins\/@acme\/kapsle-solar@1\.4\.0-[^/]+\/$/);
    expect(await baseOf(newer)).toMatch(/^\/ui\/plugins\/@acme\/kapsle-solar@1\.5\.0-[^/]+\/$/);
    expect(await baseOf(changed)).not.toBe(base);

    const url = base + MODULE_PATH;
    expect((await old.get(url)).status).toBe(200);
    expect((await newer.get(url)).status).toBe(404);
    expect((await changed.get(url)).status).toBe(404);
  });

  test('[34-02-03 §12] a plugin that does not resolve is absent from plugins.json', async ({
    ctx,
  }) => {
    const broken: InspectorPackage = {
      name: '@beta/broken',
      kind: 'inspector-driver',
      id: 'beta.broken',
      factory: `(() => { throw new Error('broken'); })()`,
    };
    const node = await startInspectorNode(ctx, 'a', [broken, SOLAR]);

    expect((await node.list()).plugins.map(({ id }) => id)).toEqual([SOLAR.id]);
  });

  test('[34 §2] hashed files are immutable, the page and plugins.json are not cached', async ({
    ctx,
  }) => {
    const node = await startInspectorNode(ctx, 'a', [SOLAR]);
    const [asset = ''] = filesOf((await node.get('/ui/')).body);
    const base = await baseOf(node);

    for (const path of [asset, base + MODULE_PATH, `${base}dist/inspector/entry.css`]) {
      expect((await node.get(path)).headers['cache-control'], path).toMatch(IMMUTABLE);
    }
    for (const path of ['/ui/', '/ui/apps/logs', '/ui/assets/missing.js', '/ui/plugins.json']) {
      const cache = (await node.get(path)).headers['cache-control'];
      expect(cache, path).toMatch(NOT_CACHED);
      expect(cache, path).not.toContain('immutable');
    }
  });

  test('[34-02-03 §7] every `/ui/*` answer has the policy, with the hash of the import map', async ({
    ctx,
  }) => {
    const node = await startInspectorNode(ctx, 'a', [SOLAR]);
    const page = (await node.get('/ui/')).body;
    const hash = createHash('sha256').update(importMapOf(page)).digest('base64');
    const policy =
      `default-src 'self'; script-src 'self' 'sha256-${hash}'; ` +
      `style-src 'self' 'unsafe-inline'; object-src 'none'; frame-ancestors 'none'`;
    const [asset = ''] = filesOf(page);
    const base = await baseOf(node);

    for (const [path, status] of [
      ['/ui/', 200],
      ['/ui/apps/logs', 200],
      [asset, 200],
      ['/ui/plugins.json', 200],
      [base + MODULE_PATH, 200],
      [`${base}package.json`, 404],
    ] as const) {
      const answer = await node.get(path);
      expect(answer.status, path).toBe(status);
      expect(answer.headers['content-security-policy'], path).toBe(policy);
    }
  });

  test('[34-02-03 §7] two built-in plugins for one target fail the `configure` of the api', async ({
    ctx,
  }) => {
    const packages = [builtinView('view-one'), builtinView('view-two')];

    const failure = await createInspectorApi(ctx, 'a', await freePort(), packages).then(
      () => 'configured',
      (error: unknown) => String(error),
    );

    expect(failure).toContain('view-one');
    expect(failure).toContain('view-two');
  });

  test('[34 §3] a client gets `inspector` with the `build` of plugins.json, then the hello', async ({
    ctx,
  }) => {
    const node = await startInspectorNode(ctx, 'a', [SOLAR]);
    const { build } = await node.list();
    const session = client(`ws://127.0.0.1:${String(node.port)}/ws`);
    await session.opened;

    session.send({ type: 'hello', v: 1 });

    await expect(session.messages.next()).resolves.toEqual({ type: 'inspector', build });
    await expect(session.messages.next()).resolves.toMatchObject({ type: 'hello', apiId: 'ws' });
  });
});
