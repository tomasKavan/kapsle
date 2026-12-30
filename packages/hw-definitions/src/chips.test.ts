import { readFileSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

import { assembleManifest, createKit } from '@kapsle/module-sdk';
import { FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import type { ChipDefinition } from './chip-definition.js';
import type { HwDefinition } from './hw-definition.js';
import { hwDefinitionKind } from './kinds.js';
import { loadChipDefinition } from './load-chip-definition.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const IDS = ['onewire/dallas/ds18b20', 'onewire/maxim/ds2438'];

interface Contribution {
  readonly kind: string;
  readonly id: string;
  readonly path: string;
  readonly export?: string;
}

interface Manifest {
  readonly name: string;
  readonly files: readonly string[];
  readonly kapsle: { readonly contributes?: readonly Contribution[] };
}

const isManifest = (value: unknown): value is Manifest =>
  typeof value === 'object' && value !== null && 'kapsle' in value && 'files' in value;

const TEXT = readFileSync(new URL('../package.json', import.meta.url), 'utf8');

function readManifest(): Manifest {
  const json: unknown = JSON.parse(TEXT);
  if (!isManifest(json)) throw new Error('not the manifest');
  return json;
}

const MANIFEST = readManifest();

const contributed = (MANIFEST.kapsle.contributes ?? []).filter((c) => c.kind === 'hw-definition');

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

type Factory = (kit: unknown) => unknown;
const isFactory = (value: unknown): value is Factory => typeof value === 'function';

/** The plugin of an id, made by the factory its manifest entry names, from the source of `path`. */
async function definitionOf(id: string): Promise<HwDefinition> {
  const entry = contributed.find((c) => c.id === id);
  if (entry === undefined) throw new Error(`no hw-definition ${id}`);
  const source = entry.path.replace(/^\.\/dist\//, '').replace(/\.js$/, '.ts');
  const module: unknown = await import(join(ROOT, 'src', source));
  if (!isRecord(module)) throw new Error(`no module of ${id}`);
  const factory = module[entry.export ?? 'default'];
  if (!isFactory(factory)) throw new Error(`no factory of ${id}`);
  const kit = createKit('hw-definition', { definition: hwDefinitionKind });
  return hwDefinitionKind.guard(await factory(kit), id);
}

async function loadShipped(id: string): Promise<ChipDefinition> {
  const plugins = new FakePluginRegistry().add('hw-definition', id, await definitionOf(id), {
    forms: {},
    package: MANIFEST.name,
    version: '0.0.0',
    root: ROOT,
  });
  const loaded = await loadChipDefinition(id, {
    plugins,
    configDir: '/nowhere',
    readFile: (path) => readFile(path, 'utf8'),
  });
  if (!loaded.ok) throw new Error(`${id}: ${JSON.stringify(loaded.issues)}`);
  return loaded.value;
}

const on = (kind: string, attribute: string) => ({ kind, attribute, disabled: false });
const off = (kind: string, attribute: string) => ({ kind, attribute, disabled: true });

describe('the shipped chips', () => {
  it('[16 §4] the manifest contributes both ids as `hw-definition` plugins', async () => {
    expect(contributed.map((c) => c.id)).toEqual(expect.arrayContaining(IDS));
    for (const id of IDS) await expect(definitionOf(id)).resolves.toHaveProperty('file');
  });

  it('[16 §4] `onewire/dallas/ds18b20` loads through its plugin, as written', async () => {
    expect(await loadShipped('onewire/dallas/ds18b20')).toEqual({
      id: 'onewire/dallas/ds18b20',
      transport: 'onewire',
      vendor: 'dallas',
      device: 'ds18b20',
      name: 'Dallas DS18B20 digital thermometer',
      identifies: { familyCode: '28' },
      features: [on('sensor.temp', 'temperature')],
    });
  });

  it('[16 §4] `onewire/maxim/ds2438` loads through its plugin, as written', async () => {
    expect(await loadShipped('onewire/maxim/ds2438')).toEqual({
      id: 'onewire/maxim/ds2438',
      transport: 'onewire',
      vendor: 'maxim',
      device: 'ds2438',
      name: 'Maxim DS2438 multi-value sensor',
      identifies: { familyCode: '26' },
      features: [
        on('sensor.temp', 'temperature'),
        on('sensor.voltage', 'VDD'),
        on('sensor.voltage', 'VAD'),
        on('sensor.voltage', 'vis'),
        off('sensor.humidity', 'HIH4000/humidity'),
        off('sensor.humidity', 'HIH5030/humidity'),
        off('sensor.humidity', 'HTM1735/humidity'),
        off('sensor.humidity', 'DATANAB/humidity'),
        off('sensor.humidity', 'humidity'),
      ],
    });
  });

  it('[16 §4] `files` of package.json publishes the YAML', async () => {
    for (const id of IDS) {
      const file = (await definitionOf(id)).file.replace(/^\.\//, '');

      expect(file).toBe(`definitions/${id}.yaml`);
      expect(MANIFEST.files).toContain('definitions');
    }
  });

  it("[04 §4] the package's `kapsle` block assembles, built in, with both ids", async () => {
    const dir = await mkdtemp(join(tmpdir(), 'kapsle-chips-'));
    try {
      const path = join(dir, 'node_modules');
      const root = join(path, MANIFEST.name);
      await mkdir(root, { recursive: true });
      await writeFile(join(root, 'package.json'), TEXT);

      const assembly = await assembleManifest({
        roots: [{ source: 'builtin', path }],
        disabled: [],
        kapsleVersion: '1.4.0',
      });

      expect(assembly.packages.map(({ name, status }) => [name, status])).toEqual([
        [MANIFEST.name, 'active'],
      ]);
      expect([...(assembly.manifest.plugins.get('hw-definition')?.keys() ?? [])]).toEqual(
        expect.arrayContaining(IDS),
      );
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });
});
