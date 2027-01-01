import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assembleManifest,
  createPluginRegistry,
  Values,
  type CoreKit,
  type PluginRegistry,
} from '@kapsle/module-sdk';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { z } from 'zod';

import * as kinds from './inspector-kinds.js';

/** What the fixture modules share with the test. */
const SHARED = 'kapsleInspectorKinds';

interface Shared {
  readonly kinds: typeof kinds;
  kit?: CoreKit;
}

const PACKAGE = '@acme/kapsle-solar';
const META = { label: { en: 'Solar' } };
const MODULE = './dist/inspector/entry.js';

/** The source of a module whose factory returns a descriptor with `members`. */
const plugin = (members: string): string => `export default (kit) => {
  globalThis.${SHARED}.kit = kit;
  return { meta: ${JSON.stringify(META)}, module: '${MODULE}', ${members} };
};`;

const DALI = `for: 'dali'`;

const GOOD = [
  { kind: 'inspector-driver', id: 'acme.view', source: plugin(DALI) },
  {
    kind: 'inspector-app',
    id: 'acme.board',
    source: plugin(`app: {
      instances: 'multi',
      config: kit.Values.struct({ inverter: kit.Values.string({}) }),
      menu: { icon: 'sun' },
    }`),
  },
  {
    kind: 'inspector-config',
    id: 'acme.editor',
    source: plugin(`for: 'auth', forKind: 'ws-extension'`),
  },
  { kind: 'inspector-extension', id: 'acme.login', source: plugin(`for: 'auth'`) },
];

const contributed = [
  ...GOOD,
  {
    kind: 'inspector-app',
    id: 'acme.fixed',
    source: plugin(`app: { instances: 'fixed', menu: { icon: 'sun' } }`),
  },
  {
    kind: 'inspector-driver',
    id: 'acme.on-window',
    source: `const width = window.innerWidth;\n${plugin(DALI)}`,
  },
  {
    kind: 'inspector-driver',
    id: 'acme.on-document',
    source: `const body = document.body;\n${plugin(DALI)}`,
  },
  // without `for`
  { kind: 'inspector-driver', id: 'acme.refused', source: plugin('') },
];

const packageJson = z.looseObject({
  name: z.string(),
  // not `contributes`: its kind is defined by ws-kit, which is not in the fixture
  kapsle: z.object({
    manifest: z.number(),
    defines: z.array(z.object({ kind: z.string(), path: z.string(), export: z.string() })),
  }),
});

async function writePackage(
  root: string,
  json: { readonly name: string } & Readonly<Record<string, unknown>>,
  files: ReadonlyMap<string, string>,
): Promise<void> {
  const dir = join(root, json.name);
  for (const [path, content] of [...files, ['package.json', JSON.stringify(json)] as const]) {
    await mkdir(join(dir, path, '..'), { recursive: true });
    await writeFile(join(dir, path), content);
  }
}

describe('the inspector kinds in a plugin registry', () => {
  let dir: string;
  let shared: Shared;
  let registry: PluginRegistry;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kapsle-ui-'));
    const builtin = join(dir, 'builtin');
    const user = join(dir, 'user');
    shared = { kinds };
    Reflect.set(globalThis, SHARED, shared);

    // the real `defines` of ui; the built module is replaced by the definitions under test
    const manifest = packageJson.parse(
      JSON.parse(await readFile(new URL('../package.json', import.meta.url), 'utf8')),
    );
    const modules = new Map<string, string>();
    for (const { path, export: name } of manifest.kapsle.defines) {
      const line = `export const ${name} = globalThis.${SHARED}.kinds.${name};\n`;
      modules.set(path, (modules.get(path) ?? '') + line);
    }
    await writePackage(builtin, manifest, modules);

    await writePackage(
      user,
      {
        name: PACKAGE,
        version: '1.4.0',
        type: 'module',
        kapsle: {
          manifest: 2,
          namespaces: ['acme'],
          contributes: contributed.map(({ kind, id }) => ({ kind, id, path: `./dist/${id}.js` })),
        },
      },
      new Map(contributed.map(({ id, source }) => [`dist/${id}.js`, source])),
    );

    const assembly = await assembleManifest({
      roots: [
        { source: 'builtin', path: builtin },
        { source: 'user', path: user },
      ],
      disabled: [],
      kapsleVersion: '1.0.0',
    });
    registry = createPluginRegistry(assembly.manifest, { driver: {}, api: {} });
  });

  afterEach(async () => {
    Reflect.deleteProperty(globalThis, SHARED);
    await rm(dir, { recursive: true, force: true });
  });

  it.each(GOOD)('[04 §6.2] an `$kind` resolves to its descriptor', async ({ kind, id }) => {
    await expect(registry.resolve(kind, id)).resolves.toMatchObject({ meta: META, module: MODULE });
  });

  it.each(GOOD)(
    '[04 §5.1a] the factory of an `$kind` gets `Values` and `plugins`, nothing else',
    async ({ kind, id }) => {
      await registry.resolve(kind, id);

      expect(Object.keys(shared.kit ?? {}).sort()).toEqual(['Values', 'plugins']);
    },
  );

  it('[34-02-03 §3] `describe` of an app gives its meta and the form `config`', async () => {
    await expect(registry.describe('inspector-app', 'acme.board')).resolves.toEqual({
      meta: META,
      forms: { config: Values.struct({ inverter: Values.string({}) }).schema },
    });
  });

  it('[34-02-03 §3] `describe` of a `fixed` app gives no form', async () => {
    await expect(registry.describe('inspector-app', 'acme.fixed')).resolves.toEqual({
      meta: META,
      forms: {},
    });
  });

  it.each([
    ['window', 'acme.on-window'],
    ['document', 'acme.on-document'],
  ])(
    '[34-02-03 §12] a descriptor that reads `%s` on import fails at `resolve`, not later',
    async (name, id) => {
      // the manifest alone answers these
      expect(registry.has('inspector-driver', id)).toBe(true);
      expect(registry.list('inspector-driver')).toContain(id);
      expect(registry.locate('inspector-driver', id)).toMatchObject({
        package: PACKAGE,
        version: '1.4.0',
      });

      await expect(registry.resolve('inspector-driver', id)).rejects.toThrow(
        `${name} is not defined`,
      );
      // its neighbour in the same package still works
      await expect(registry.resolve('inspector-driver', 'acme.view')).resolves.toBeDefined();
    },
  );

  it('[34-02-03 §11] `resolve` rejects a descriptor the guard refuses', async () => {
    await expect(registry.resolve('inspector-driver', 'acme.view')).resolves.toBeDefined();

    await expect(registry.resolve('inspector-driver', 'acme.refused')).rejects.toThrow(
      'acme.refused',
    );
  });
});
