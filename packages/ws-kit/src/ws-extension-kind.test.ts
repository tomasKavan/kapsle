import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assembleManifest,
  createKit,
  createPluginRegistry,
  Values,
  type CoreKit,
  type PluginRegistry,
} from '@kapsle/module-sdk';
import { FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import { wsExtensionKind } from './ws-extension-kind.js';
import { ws } from './ws.js';

const ID = 'acme.echo';
const META = { label: { en: 'Echo' } };

/** A descriptor with the required members only (33 §7). */
const descriptor = () => ({
  meta: META,
  config: Values.struct({ idp: Values.string({}) }),
  create: () => ({}),
});

const guard = (mod: unknown): unknown => wsExtensionKind.guard(mod, ID);

/** The guard accepts a good export, so a throw below is about the bad one. */
function expectRejected(mod: unknown): void {
  expect(() => guard(descriptor())).not.toThrow();
  expect(() => guard(mod)).toThrow();
}

const without = (key: 'meta' | 'config' | 'create'): object =>
  Object.fromEntries(Object.entries(descriptor()).filter(([name]) => name !== key));

const packageJson = z.object({
  name: z.string(),
  version: z.string(),
  type: z.literal('module'),
  kapsle: z.looseObject({
    defines: z.array(z.object({ kind: z.string(), path: z.string(), export: z.string() })),
  }),
});

const readManifest = async () =>
  packageJson.parse(
    JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')),
  );

describe('ws-extension kind', () => {
  it('[04 §3] the manifest defines `ws-extension`; the named export is a KindDefinition', async () => {
    const { kapsle } = await readManifest();
    const entry = kapsle.defines.find(({ kind }) => kind === 'ws-extension');
    expect(entry?.path).toMatch(/^\.\/dist\/.+\.js$/);

    // the source of the built module the entry names
    const source = entry?.path.replace('./dist/', './').replace(/\.js$/, '.ts') ?? '';
    const module = z
      .record(z.string(), z.unknown())
      .parse(await import(new URL(source, import.meta.url).href));

    expect(module[entry?.export ?? '']).toBe(wsExtensionKind);
  });

  it('[04 §5.1] is the nestable kind `ws-extension` with a label', () => {
    expect(wsExtensionKind.kind).toBe('ws-extension');
    expect(wsExtensionKind.meta.label).toBeDefined();
    expect(wsExtensionKind.nestable).toBe(true);
  });

  it('[04 §5.1] the guard returns a descriptor unchanged', () => {
    const mod = descriptor();

    expect(guard(mod)).toBe(mod);
  });

  it('[04 §5.1] the guard returns a descriptor with the optional members unchanged', () => {
    const mod = {
      ...descriptor(),
      rules: () => [],
      declaredLinks: () => ({ drivers: [] }),
      declaredResources: () => [],
    };

    expect(guard(mod)).toBe(mod);
  });

  it.each<[string, unknown]>([
    ['undefined', undefined],
    ['null', null],
    ['a string', 'echo'],
    ['without `meta`', without('meta')],
    ['without `meta.label`', { ...descriptor(), meta: {} }],
    ['without `config`', without('config')],
    ['with a `null` config', { ...descriptor(), config: null }],
    ['with a string config', { ...descriptor(), config: 'struct' }],
    ['with an empty object as config', { ...descriptor(), config: {} }],
  ])('[04 §5.1] the guard rejects an export that is %s', (_name, mod) => {
    expectRejected(mod);
  });

  it.each<[string, unknown]>([
    ['without `create`', without('create')],
    ['with a `create` that is no function', { ...descriptor(), create: {} }],
  ])('[33 §7] the guard rejects a descriptor %s', (_name, mod) => {
    expectRejected(mod);
  });

  it.each<[string, object]>([
    ["`role: 'auth'`", { role: 'auth' }],
    ['`needsPublicUrl: true`', { needsPublicUrl: true }],
    ['both', { role: 'auth', needsPublicUrl: true }],
  ])('[33 §7] the guard returns a descriptor with %s unchanged', (_name, members) => {
    const mod = { ...descriptor(), ...members };

    expect(guard(mod)).toBe(mod);
    expect(mod).toMatchObject(members);
  });

  it.each([['acl'], [''], [true], [null]])('[33 §7] the guard rejects the `role` %j', (role) => {
    expectRejected({ ...descriptor(), role });
  });

  it.each([[false], ['true'], [1], [null]])(
    '[33 §7] the guard rejects the `needsPublicUrl` %j',
    (needsPublicUrl) => {
      expectRejected({ ...descriptor(), needsPublicUrl });
    },
  );

  it.each(['rules', 'declaredLinks', 'declaredResources'])(
    '[04 §5.1] the guard rejects a `%s` that is no function',
    (key) => {
      expectRejected({ ...descriptor(), [key]: [] });
    },
  );

  it('[04 §5.1a] the owner kit is the `ws` of ws-kit, whose `refusal` makes a WsRefusal', () => {
    const kit = wsExtensionKind.kit?.(new FakePluginRegistry());

    expect(Object.keys(kit ?? {})).toEqual(['ws']);
    expect(kit?.ws).toBe(ws);
    const refusal = kit?.ws.refusal(4401, 'no auth');
    expect(refusal).toBeInstanceOf(Error);
    expect(refusal).toMatchObject({ code: 4401, reason: 'no auth' });
  });

  it('[04 §11] `createKit` gives CoreKit and `ws`', () => {
    const kit = createKit('ws-extension', { definition: wsExtensionKind });

    expect(Object.keys(kit).sort()).toEqual(['Values', 'plugins', 'ws']);
    expect(kit.ws).toBe(ws);
  });
});

/** What the fixture modules share with the test. */
const SHARED = 'kapsleWsExtensionKind';

interface Shared {
  readonly definition: typeof wsExtensionKind;
  kit?: CoreKit;
}

const extension = (members: string): string => `(kit) => {
  globalThis.${SHARED}.kit = kit;
  return { meta: ${JSON.stringify(META)}, ${members} };
}`;

const CONFIG = 'config: kit.Values.struct({ idp: kit.Values.string({}) })';

const contributed = [
  { kind: 'ws-extension', id: ID, source: extension(`${CONFIG}, create: () => ({})`) },
  { kind: 'ws-extension', id: 'acme.no-create', source: extension(CONFIG) },
  { kind: 'ws-extension', id: 'acme.no-config', source: extension('create: () => ({})') },
  {
    kind: 'api',
    id: 'acme.api',
    source: `(kit) => ({
  meta: { label: { en: 'Api' } },
  config: kit.Values.struct({ extension: kit.Values.plugin('ws-extension') }),
})`,
  },
];

async function writePackage(
  root: string,
  json: { readonly name: string } & Readonly<Record<string, unknown>>,
  files: Readonly<Record<string, string>>,
): Promise<void> {
  const dir = join(root, json.name);
  const all = { ...files, 'package.json': JSON.stringify(json) };
  for (const [path, content] of Object.entries(all)) {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), content);
  }
}

describe('ws-extension kind in a plugin registry', () => {
  let dir: string;
  let shared: Shared;
  let registry: PluginRegistry;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kapsle-ws-kit-'));
    const builtin = join(dir, 'builtin');
    const user = join(dir, 'user');
    shared = { definition: wsExtensionKind };
    Reflect.set(globalThis, SHARED, shared);

    // the owner of `api`
    await writePackage(
      builtin,
      {
        name: '@kapsle/module-sdk',
        version: '1.0.0',
        type: 'module',
        kapsle: {
          manifest: 2,
          defines: [{ kind: 'api', path: './dist/kinds.js', export: 'apiKind' }],
        },
      },
      {
        'dist/kinds.js': `export const apiKind = { kind: 'api', meta: { label: { en: 'Api' } }, guard: (mod) => mod };`,
      },
    );

    // the real manifest of ws-kit; its built module is replaced by the definition under test
    const manifest = await readManifest();
    await writePackage(
      builtin,
      manifest,
      Object.fromEntries(
        manifest.kapsle.defines.map((entry) => [
          entry.path,
          `export const ${entry.export} = globalThis.${SHARED}.definition;`,
        ]),
      ),
    );

    await writePackage(
      user,
      {
        name: '@acme/kapsle-echo',
        version: '1.0.0',
        type: 'module',
        kapsle: {
          manifest: 2,
          namespaces: ['acme'],
          contributes: contributed.map(({ kind, id }) => ({ kind, id, path: `./dist/${id}.js` })),
        },
      },
      Object.fromEntries(
        contributed.map(({ id, source }) => [`dist/${id}.js`, `export default ${source};`]),
      ),
    );

    const assembly = await assembleManifest({
      roots: [
        { source: 'builtin', path: builtin },
        { source: 'user', path: user },
      ],
      disabled: [],
      kapsleVersion: '1.0.0',
    });
    registry = createPluginRegistry(assembly.manifest, { driver: {}, api: { ws } });
  });

  afterEach(async () => {
    Reflect.deleteProperty(globalThis, SHARED);
    await rm(dir, { recursive: true, force: true });
  });

  it('[04 §11] a factory gets CoreKit and `ws`, nothing of another kind', async () => {
    await registry.resolve('ws-extension', ID);

    expect(Object.keys(shared.kit ?? {}).sort()).toEqual(['Values', 'plugins', 'ws']);
    expect(shared.kit).toHaveProperty('ws', ws);
  });

  it('[04 §6.2] an extension resolves and `describe` gives its meta and `config` form', async () => {
    await expect(registry.resolve('ws-extension', ID)).resolves.toMatchObject({ meta: META });

    await expect(registry.describe('ws-extension', ID)).resolves.toEqual({
      meta: META,
      forms: { config: Values.struct({ idp: Values.string({}) }).schema },
    });
  });

  it.each(['acme.no-create', 'acme.no-config'])(
    '[04 §6.2] the extension `%s`, of a wrong shape, is refused',
    async (id) => {
      await expect(registry.resolve('ws-extension', ID)).resolves.toBeDefined();

      await expect(registry.resolve('ws-extension', id)).rejects.toThrow();
    },
  );

  it('[04 §8] an `api` whose config has `Values.plugin("ws-extension")` resolves', async () => {
    await expect(registry.resolve('api', 'acme.api')).resolves.toMatchObject({
      meta: { label: { en: 'Api' } },
    });
  });
});
