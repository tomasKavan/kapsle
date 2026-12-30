import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import * as sdk from '@kapsle/module-sdk';
import { ws, wsExtensionKind } from '@kapsle/ws-kit';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { l10nPlugin } from './l10n-plugin.js';
import { members } from './testing/l10n-fixtures.js';
import { wsPlugin } from './ws-plugin.js';

interface Entry {
  readonly kind: string;
  readonly id?: string;
  readonly path: string;
  readonly export: string;
}

const text = (value: unknown): string => {
  if (typeof value !== 'string') throw new Error('not a string');
  return value;
};

const entries = (value: unknown = []): Entry[] => {
  if (!Array.isArray(value)) throw new Error('not a list');
  return value.map((item: unknown) => {
    const { kind, id, path, export: name } = members(item);
    return {
      kind: text(kind),
      ...(id === undefined ? {} : { id: text(id) }),
      path: text(path),
      export: text(name),
    };
  });
};

async function readManifest(pkg: string) {
  const url = new URL(`../../${pkg}/package.json`, import.meta.url);
  const json = members(JSON.parse(await readFile(url, 'utf8')));
  const { defines, contributes } = members(json['kapsle']);
  return {
    json,
    name: text(json['name']),
    defines: entries(defines),
    contributes: entries(contributes),
  };
}

const descriptor = () => l10nPlugin(sdk.createKit('ws-extension', { definition: wsExtensionKind }));

describe('the `l10n` plugin', () => {
  it('[32 §1] api-ws contributes the `ws-extension` `l10n`', async () => {
    const { contributes } = await readManifest('api-ws');
    const entry = contributes.find(({ kind, id }) => kind === 'ws-extension' && id === 'l10n');
    expect(entry?.export).toBe('l10nPlugin');

    // the source of the built module the entry names
    const source = entry?.path.replace('./dist/', './').replace(/\.js$/, '.ts') ?? '';
    const module = members(await import(new URL(source, import.meta.url).href));
    expect(module['l10nPlugin']).toBe(l10nPlugin);
  });

  it('[32 §6] `defaultLang` is `en` and `cacheEntries` 64 by default', async () => {
    const { config } = await descriptor();

    expect(config.codec.decode({})).toEqual({ defaultLang: 'en', cacheEntries: 64 });
    expect(config.codec.decode({ defaultLang: 'cs', cacheEntries: 2 })).toEqual({
      defaultLang: 'cs',
      cacheEntries: 2,
    });
  });

  it.each([
    { defaultLang: 5 },
    { cacheEntries: '64' },
    { cacheEntries: -1 },
    { cacheEntries: 65_536 },
  ])('[32 §6] the config %j is refused', async (body) => {
    const { config } = await descriptor();

    expect(config.codec.validate(body)).toBe(false);
  });
});

/** What the fixture modules share with the test. */
const SHARED = 'kapsleApiWsL10n';

describe('the `l10n` plugin in a plugin registry', () => {
  let dir: string;
  let registry: sdk.PluginRegistry;

  /** The package with its real manifest; its built modules give what the sources export. */
  async function writePackage(root: string, pkg: string): Promise<void> {
    const { json, name, defines, contributes } = await readManifest(pkg);
    const at = join(root, name);
    const files = new Map<string, Set<string>>();
    for (const entry of [...defines, ...contributes]) {
      files.set(entry.path, (files.get(entry.path) ?? new Set()).add(entry.export));
    }
    await mkdir(at, { recursive: true });
    await writeFile(join(at, 'package.json'), JSON.stringify(json));
    for (const [path, names] of files) {
      await mkdir(join(at, path, '..'), { recursive: true });
      const source = [...names]
        .map((name) => `export const ${name} = globalThis.${SHARED}.${name};`)
        .join('\n');
      await writeFile(join(at, path), source);
    }
  }

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'kapsle-api-ws-'));
    Reflect.set(globalThis, SHARED, {
      driverKind: sdk.driverKind,
      apiKind: sdk.apiKind,
      deviceKindDefinition: undefined,
      wsExtensionKind,
      wsPlugin,
      l10nPlugin,
    });
    for (const pkg of ['module-sdk', 'ws-kit', 'api-ws']) await writePackage(dir, pkg);
    const assembly = await sdk.assembleManifest({
      roots: [{ source: 'builtin', path: dir }],
      disabled: [],
      kapsleVersion: '1.0.0',
    });
    registry = sdk.createPluginRegistry(assembly.manifest, { driver: {}, api: { ws } });
  });

  afterEach(async () => {
    Reflect.deleteProperty(globalThis, SHARED);
    await rm(dir, { recursive: true, force: true });
  });

  it('[04 §8] the api `ws` with `l10n` in `extensions` resolves', async () => {
    const api = await registry.resolve<sdk.ModuleDescriptor<unknown>>('api', 'ws');
    const config = api.config.codec.decode({ extensions: [{ use: 'l10n', config: {} }] });
    expect(config).toMatchObject({ extensions: [{ use: 'l10n' }] });

    const extension = await registry.resolve('ws-extension', 'l10n');
    expect(wsExtensionKind.guard(extension, 'l10n')).toBe(extension);
  });
});
