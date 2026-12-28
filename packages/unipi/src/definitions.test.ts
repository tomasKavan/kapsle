import { existsSync, readFileSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

import {
  hwDefinitionKind,
  loadDefinition,
  resolveDefinition,
  type HwDefinition,
  type HwDefinitionPlugin,
  type ResolvedChannel,
  type ResolvedDefinition,
  type ResolvedNode,
  type UnresolvedDefinition,
} from '@kapsle/hw-definitions';
import { createKit, type DevicePlugin, type DeviceType } from '@kapsle/module-sdk';
import { FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import * as unipi from './index.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));

interface Manifest {
  readonly name: string;
  readonly files: readonly string[];
  readonly kapsle: {
    readonly contributes: readonly {
      readonly kind: string;
      readonly id: string;
      readonly export: string;
    }[];
  };
}

const isManifest = (value: unknown): value is Manifest =>
  typeof value === 'object' && value !== null && 'kapsle' in value && 'files' in value;

function readManifest(): Manifest {
  const json: unknown = JSON.parse(
    readFileSync(new URL('../package.json', import.meta.url), 'utf8'),
  );
  if (!isManifest(json)) throw new Error('not the manifest');
  return json;
}

const MANIFEST = readManifest();

const contributed = (kind: string) => MANIFEST.kapsle.contributes.filter((c) => c.kind === kind);
const exportsByName: Readonly<Record<string, unknown>> = unipi;

type Fields =
  Parameters<typeof resolveDefinition>[1] extends ReadonlyMap<string, DeviceType<infer F>>
    ? F
    : never;

/** An export of the package, which a manifest entry names, as a factory of type `T`. */
const isDefinitionFactory = (value: unknown): value is HwDefinitionPlugin =>
  typeof value === 'function';
const isDeviceFactory = (value: unknown): value is DevicePlugin<Fields> =>
  typeof value === 'function';

function factoryOf<T>(name: string, is: (value: unknown) => value is T): T {
  const found = exportsByName[name];
  if (!is(found)) throw new Error(`no factory ${name}`);
  return found;
}

/** The `hw-definition` plugins of the manifest, as their factories return them. */
function plugins(): Promise<readonly { id: string; definition: HwDefinition }[]> {
  return Promise.all(
    contributed('hw-definition').map(async (c) => {
      const factory = factoryOf(c.export, isDefinitionFactory);
      const kit = createKit('hw-definition', { definition: hwDefinitionKind });
      return { id: c.id, definition: hwDefinitionKind.guard(await factory(kit), c.id) };
    }),
  );
}

async function loadAll(): Promise<readonly UnresolvedDefinition[]> {
  const found = await plugins();
  const registry = new FakePluginRegistry();
  for (const { id, definition } of found) {
    registry.add('hw-definition', id, definition, {
      forms: {},
      package: MANIFEST.name,
      version: '0.0.0',
      root: ROOT,
    });
  }
  return Promise.all(
    found.map(async ({ id }) => {
      const loaded = await loadDefinition(id, {
        plugins: registry,
        configDir: '/nowhere',
        readFile: (path) => readFile(path, 'utf8'),
      });
      if (!loaded.ok) throw new Error(`${id}: ${JSON.stringify(loaded.issues)}`);
      return loaded.value;
    }),
  );
}

/** The `unipi.*` types of the manifest. */
async function deviceTypes(): Promise<ReadonlyMap<string, DeviceType<Fields>>> {
  const types = await Promise.all(
    contributed('device').map(async (c) => {
      const factory = factoryOf(c.export, isDeviceFactory);
      return [c.id, await factory(createKit('device'))] as const;
    }),
  );
  return new Map(types);
}

async function resolveAll(): Promise<readonly ResolvedDefinition[]> {
  const types = await deviceTypes();
  return (await loadAll()).map((def) => {
    const resolved = resolveDefinition(def, types);
    if (!resolved.ok) throw new Error(`${def.id}: ${JSON.stringify(resolved.issues)}`);
    return resolved.value;
  });
}

/** The one definition of a board code. */
async function board(code: string): Promise<ResolvedDefinition> {
  const found = (await resolveAll()).filter((def) => def.identifies.boardCodes?.includes(code));
  expect(found).toHaveLength(1);
  const [def] = found;
  if (def === undefined) throw new Error(`no definition for board code ${code}`);
  return def;
}

/** Channels per kind. */
function channelCounts(def: ResolvedDefinition): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const { kind, channels } of def.features) {
    counts[kind] = (counts[kind] ?? 0) + channels.length;
  }
  return counts;
}

/** Every channel of one kind, over all definitions. At least one. */
async function channelsOf(kind: string): Promise<readonly ResolvedChannel[]> {
  const found = (await resolveAll())
    .flatMap((def) => def.features)
    .filter((feature) => feature.kind === kind)
    .flatMap((feature) => feature.channels);
  expect(found.length).toBeGreaterThan(0);
  return found;
}

function unionOf(node: ResolvedNode | undefined): Extract<ResolvedNode, { type: 'union' }> {
  if (node?.type !== 'union') throw new Error(`not a union: ${String(node?.type)}`);
  return node;
}

function membersOf(node: ResolvedNode | undefined): Readonly<Record<string, ResolvedNode>> {
  if (node?.type !== 'struct') throw new Error(`not a struct: ${String(node?.type)}`);
  return node.members;
}

const modes = (node: ResolvedNode | undefined) =>
  unionOf(node).options.map(({ code, variant }) => [code, variant]);

const MODES = [
  [0, 'voltage10'],
  [1, 'current20'],
];

describe('the Patron section-1 definitions', () => {
  it('[38 §2] each `hw-definition` is `modbus/unipi/<device>`, passes the guard and ships its file', async () => {
    const found = await plugins();

    expect(found.length).toBeGreaterThan(0);
    for (const { id, definition } of found) {
      expect(id).toMatch(/^modbus\/unipi\/[a-z0-9][a-z0-9._-]*$/);
      expect(existsSync(`${ROOT}/${definition.file}`), definition.file).toBe(true);
      const [top] = definition.file.replace(/^\.\//, '').split('/');
      expect(MANIFEST.files).toContain(top);
    }
  });

  it('[38 §3] each loads with no issue: `id`, `transport`, `vendor: unipi`', async () => {
    const definitions = await loadAll();

    expect(definitions.map((def) => def.id)).toEqual(contributed('hw-definition').map((c) => c.id));
    for (const def of definitions) {
      expect(def).toMatchObject({ transport: 'modbus', vendor: 'unipi' });
    }
  });

  it('[38 §4] each resolves with the `unipi.*` types with no issue', async () => {
    await expect(resolveAll()).resolves.toHaveLength(contributed('hw-definition').length);
  });

  it('[38 §3.1] `unipi.handshake`; one definition for board code 00 and one for 01, with its census', async () => {
    for (const def of await resolveAll()) expect(def.handshake).toBe('unipi.handshake');

    const none = { di: 0, do: 0, ro: 0, ai: 0, ao: 0 };
    expect({ ...none, ...(await board('00')).census }).toEqual({
      ...none,
      di: 4,
      do: 4,
      ai: 1,
      ao: 1,
    });
    expect({ ...none, ...(await board('01')).census }).toEqual({ ...none, di: 8, ro: 8 });
  });

  it('[12 §11] board code 00 has the kinds of its board and no other', async () => {
    expect(channelCounts(await board('00'))).toEqual({
      'unipi.di': 4,
      'unipi.do': 4,
      'unipi.led': 4,
      'unipi.ai': 1,
      'unipi.ao': 1,
      'unipi.sectionWatchdog': 1,
      'unipi.pwmOpt': 1,
      'unipi.info': 1,
      'unipi.storage': 1,
    });
  });

  it('[12 §11] board code 01 has the kinds of its board and no other', async () => {
    expect(channelCounts(await board('01'))).toEqual({
      'unipi.di': 8,
      'unipi.ro': 8,
      'unipi.sectionWatchdog': 1,
      'unipi.info': 1,
      'unipi.storage': 1,
    });
  });

  it('[12 §11.1] `unipi.di` has `value`, `counter`, `debounce` and `directSwitch`', async () => {
    for (const { fields } of await channelsOf('unipi.di')) {
      expect(Object.keys(membersOf(fields['@']))).toEqual(
        expect.arrayContaining(['value', 'counter']),
      );
      expect(fields['debounce']).toBeDefined();
      expect(Object.keys(membersOf(fields['directSwitch'])).sort()).toEqual([
        'enable',
        'polarity',
        'toggle',
      ]);
    }
  });

  it('[38 §4] the mode of `unipi.do` is derived: `zero: bool`, `nonZero: pwm`', async () => {
    for (const { fields } of await channelsOf('unipi.do')) {
      expect(fields['@']).toMatchObject({ type: 'derived', zero: 'bool', nonZero: 'pwm' });
    }
  });

  it('[12 §11.1] `unipi.ai` offers voltage10 and current20; both fields use one mode register', async () => {
    for (const { fields } of await channelsOf('unipi.ai')) {
      const value = unionOf(membersOf(fields['@'])['value']);
      const inputMode = unionOf(fields['inputMode']);

      expect(modes(value)).toEqual(MODES);
      expect(modes(inputMode)).toEqual(MODES);
      expect(inputMode.tag.write).toEqual(value.tag.write ?? inputMode.tag.write);
      expect([inputMode.tag.read.space, inputMode.tag.read.addr]).toEqual([
        value.tag.read.space,
        value.tag.read.addr,
      ]);
    }
  });

  it('[12 §15] `unipi.ao` offers voltage10 and current20, and no `resistance`', async () => {
    for (const { fields } of await channelsOf('unipi.ao')) {
      // The options are the modes the channel offers: `resistance` is not one.
      expect(modes(fields['@'])).toEqual(MODES);
    }
  });

  it('[12 §11.2] `unipi.storage` has its two percentages, and no block covers 4002 or later', async () => {
    for (const { fields } of await channelsOf('unipi.storage')) {
      expect(Object.keys(fields).sort()).toEqual(['eraseCyclesPct', 'goodBlocksPct']);
    }
    for (const def of await resolveAll()) {
      for (const block of def.blocks) {
        expect(block.start + block.count, `${def.id} ${block.id}`).toBeLessThanOrEqual(4002);
      }
    }
  });

  it('[14 §8] the `rate` of every block is fast, medium or slow', async () => {
    const blocks = (await loadAll()).flatMap((def) => def.blocks);

    expect(blocks.length).toBeGreaterThan(0);
    for (const { rate } of blocks) expect(['fast', 'medium', 'slow']).toContain(rate);
  });
});
