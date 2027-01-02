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

/** A Patron section: `brain-*` is section 1, `board-*` a board of a later section. */
const isPatron = (def: UnresolvedDefinition): boolean =>
  /^modbus\/unipi\/(brain|board)-/.test(def.id);

const loadPatrons = async (): Promise<readonly UnresolvedDefinition[]> =>
  (await loadAll()).filter(isPatron);

/**
 * The Patron definitions, resolved. The others use `sensor.*` of `driver-kit`, which `unipi` does
 * not import: sim33 resolves those.
 */
async function resolveAll(): Promise<readonly ResolvedDefinition[]> {
  const types = await deviceTypes();
  return (await loadPatrons()).map((def) => {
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

/** The board codes of section 1 of a Patron. */
const SECTION_1 = ['00', '01'];

/** Every channel of one kind, over the definitions of `codes`, or over all. At least one. */
async function channelsOf(
  kind: string,
  codes?: readonly string[],
): Promise<readonly ResolvedChannel[]> {
  const definitions =
    codes === undefined ? await resolveAll() : await Promise.all(codes.map((code) => board(code)));
  const found = definitions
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

/** The modes of an AI on a section 2 or 3 (research/02 §4.5). */
const SIX_MODES = [
  [0, 'off'],
  [1, 'voltage10'],
  [2, 'voltage2_5'],
  [3, 'current20'],
  [4, 'resistance3w'],
  [5, 'resistance2w'],
];

const DIRECT_SWITCH = ['enable', 'polarity', 'toggle'];

/** Both fields of an AI offer `expected`, on one mode register. */
function expectAiModes({ fields }: ResolvedChannel, expected: typeof MODES): void {
  const value = unionOf(membersOf(fields['@'])['value']);
  const inputMode = unionOf(fields['inputMode']);

  expect(modes(value)).toEqual(expected);
  expect(modes(inputMode)).toEqual(expected);
  expect(inputMode.tag.write).toEqual(value.tag.write ?? inputMode.tag.write);
  expect([inputMode.tag.read.space, inputMode.tag.read.addr]).toEqual([
    value.tag.read.space,
    value.tag.read.addr,
  ]);
}

describe('the Patron definitions', () => {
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

  it('[38 §3] each loads with no issue: `id`, `transport`, `vendor: unipi`, `device`', async () => {
    const definitions = await loadAll();

    expect(definitions.map((def) => def.id)).toEqual(contributed('hw-definition').map((c) => c.id));
    for (const def of definitions) {
      expect(def).toMatchObject({
        transport: 'modbus',
        vendor: 'unipi',
        device: def.id.split('/').at(-1),
      });
    }
  });

  it('[38 §4] each resolves with the `unipi.*` types with no issue', async () => {
    const patrons = await loadPatrons();

    expect(patrons.length).toBeGreaterThan(0);
    await expect(resolveAll()).resolves.toHaveLength(patrons.length);
  });

  it('[38 §3.1] `unipi.handshake`; one definition per board code 00, 01, 08 and 13, with its census', async () => {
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
    expect({ ...none, ...(await board('08')).census }).toEqual({ ...none, di: 16, ro: 14 });
    expect({ ...none, ...(await board('13')).census }).toEqual({
      ...none,
      di: 4,
      ro: 5,
      ai: 4,
      ao: 4,
    });
  });

  // These boards are in a Neuron too.
  describe.each(['00', '08', '13'])('board code %s', (code) => {
    it('[14 §4] the `name` of its definition does not say "Patron"', async () => {
      const { name } = await board(code);

      expect(name).toBeTruthy();
      expect(JSON.stringify(name)).not.toMatch(/patron/i);
    });

    it('[14 §4] the label of its plugin does not say "Patron"', async () => {
      const { id } = await board(code);
      const label = (await plugins()).find((p) => p.id === id)?.definition.meta.label;

      expect(label).toBeTruthy();
      expect(JSON.stringify(label)).not.toMatch(/patron/i);
    });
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

  it('[12 §11] board code 08 has the kinds of its board and no other', async () => {
    expect(channelCounts(await board('08'))).toEqual({
      'unipi.di': 16,
      'unipi.ro': 14,
      'unipi.sectionWatchdog': 1,
      'unipi.info': 1,
    });
  });

  it('[12 §11] board code 13 has the kinds of its board and no other', async () => {
    expect(channelCounts(await board('13'))).toEqual({
      'unipi.di': 4,
      'unipi.ro': 5,
      'unipi.ai': 4,
      'unipi.ao': 4,
      'unipi.sectionWatchdog': 1,
      'unipi.info': 1,
    });
  });

  it('[12 §11.1] every `unipi.di` has `value`, `counter` and `debounce`', async () => {
    for (const { fields } of await channelsOf('unipi.di')) {
      expect(Object.keys(membersOf(fields['@']))).toEqual(
        expect.arrayContaining(['value', 'counter']),
      );
      expect(fields['debounce']).toBeDefined();
    }
  });

  it('[38 §4] every DI of board codes 00, 01 and 13 has `directSwitch`', async () => {
    for (const { fields } of await channelsOf('unipi.di', [...SECTION_1, '13'])) {
      expect(Object.keys(membersOf(fields['directSwitch'])).sort()).toEqual(DIRECT_SWITCH);
    }
  });

  it('[38 §4] board code 08 has `directSwitch` on DI 1–14 and leaves it out on 15 and 16', async () => {
    const channels = await channelsOf('unipi.di', ['08']);

    expect(channels.map(({ nn }) => nn)).toEqual(Array.from({ length: 16 }, (_, i) => i + 1));
    for (const { nn, fields } of channels) {
      const directSwitch = fields['directSwitch'];
      expect(
        directSwitch === undefined ? [] : Object.keys(membersOf(directSwitch)).sort(),
        `DI ${String(nn)}`,
      ).toEqual(nn <= 14 ? DIRECT_SWITCH : []);
    }
  });

  it('[38 §4] the mode of `unipi.do` is derived: `zero: bool`, `nonZero: pwm`', async () => {
    for (const { fields } of await channelsOf('unipi.do')) {
      expect(fields['@']).toMatchObject({ type: 'derived', zero: 'bool', nonZero: 'pwm' });
    }
  });

  it('[12 §11.1] `unipi.ai` of section 1 offers voltage10 and current20, on one mode register', async () => {
    for (const channel of await channelsOf('unipi.ai', ['00'])) expectAiModes(channel, MODES);
  });

  it('[12 §11.1] `unipi.ai` of board code 13 offers codes 0–5, on one mode register', async () => {
    for (const channel of await channelsOf('unipi.ai', ['13'])) expectAiModes(channel, SIX_MODES);
  });

  it('[12 §15] `unipi.ao` of section 1 offers voltage10 and current20, and no `resistance`', async () => {
    for (const { fields } of await channelsOf('unipi.ao', ['00'])) {
      // The options are the modes the channel offers: `resistance` is not one.
      expect(modes(fields['@'])).toEqual(MODES);
    }
  });

  it('[38 §4] `unipi.ao` of board code 13 has `mode: { fixed: voltage10 }`, scaled 0.0025', async () => {
    for (const { fields } of await channelsOf('unipi.ao', ['13'])) {
      expect(fields['@']).toMatchObject({
        type: 'fixed',
        variant: 'voltage10',
        members: {
          value: { type: 'value', read: { scale: 0.0025 }, write: { scale: 0.0025 } },
        },
      });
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
    const blocks = (await loadPatrons()).flatMap((def) => def.blocks);

    expect(blocks.length).toBeGreaterThan(0);
    for (const { rate } of blocks) expect(['fast', 'medium', 'slow']).toContain(rate);
  });
});

const XG18 = 'modbus/unipi/xg18';
const IAQ_TH = 'modbus/unipi/iaq-th';
const IAQ_THC = 'modbus/unipi/iaq-thc';

async function loaded(id: string): Promise<UnresolvedDefinition> {
  const found = (await loadAll()).find((def) => def.id === id);
  if (found === undefined) throw new Error(`no definition ${id}`);
  return found;
}

/** Channels per kind, of the features as written. */
function written(def: UnresolvedDefinition): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const { kind, count } of def.features) counts[kind] = (counts[kind] ?? 0) + count;
  return counts;
}

const temperatures = async (id: string) =>
  (await loaded(id)).features.filter(({ kind }) => kind === 'sensor.temp');

/** One of each, on the variant with the CO2 sensor (12 §11.3). */
const IAQ_KINDS = {
  'sensor.temp': 1,
  'sensor.humidity': 1,
  'sensor.dewPoint': 1,
  'sensor.absHumidity': 1,
  'sensor.co2': 1,
  'sensor.vocIndex': 1,
  'sensor.vocAccuracy': 1,
  'sensor.vocCo2Eq': 1,
  'sensor.lux': 1,
  'sensor.pressure': 1,
  'unipi.uptime': 1,
  'unipi.ledLevel': 1,
  'unipi.ro': 1,
};

describe('the xG18 and IAQ definitions', () => {
  it('[38 §2] the manifest has `modbus/unipi/xg18`, `iaq-th` and `iaq-thc`', async () => {
    expect((await plugins()).map(({ id }) => id)).toEqual(
      expect.arrayContaining([XG18, IAQ_TH, IAQ_THC]),
    );
  });

  it('[12 §10] the IAQ definitions have `handshake: none`', async () => {
    for (const id of [IAQ_TH, IAQ_THC]) {
      expect((await loaded(id)).handshake, id).toBe('none');
    }
  });

  it('[12 §10] the xG18 has `unipi.handshake` and a census with no I/O', async () => {
    const { handshake, census } = await loaded(XG18);

    expect(handshake).toBe('unipi.handshake');
    expect(census).toBeDefined();
    const none = { di: 0, do: 0, ro: 0, ai: 0, ao: 0 };
    expect({ ...none, ...census }).toEqual(none);
  });

  it('[12 §11.3] the xG18 has 8 `sensor.temp` and no other kind', async () => {
    expect(written(await loaded(XG18))).toEqual({ 'sensor.temp': 8 });
  });

  it('[12 §11.3] each `sensor.temp` of the xG18 has `value`, `valid` and `intervalS`', async () => {
    const features = await temperatures(XG18);

    expect(features.length).toBeGreaterThan(0);
    for (const feature of features) {
      expect(Object.keys(feature)).toEqual(expect.arrayContaining(['value', 'valid', 'intervalS']));
    }
  });

  it('[12 §11.3] `iaq-thc` has one of each quantity, `uptime`, `ledLevel` and the output', async () => {
    expect(written(await loaded(IAQ_THC))).toEqual(IAQ_KINDS);
  });

  it('[12 §11.3] `iaq-th` has the same without `sensor.co2`', async () => {
    const withoutCo2 = Object.entries(IAQ_KINDS).filter(([kind]) => kind !== 'sensor.co2');

    expect(written(await loaded(IAQ_TH))).toEqual(Object.fromEntries(withoutCo2));
  });

  it('[12 §11.3] `sensor.temp` of the IAQ is bare: no `valid`, no `intervalS`', async () => {
    for (const id of [IAQ_TH, IAQ_THC]) {
      const features = await temperatures(id);

      expect(features.length, id).toBeGreaterThan(0);
      for (const feature of features) {
        expect(Object.keys(feature)).not.toContain('valid');
        expect(Object.keys(feature)).not.toContain('intervalS');
      }
    }
  });

  it('[15 §5] the `rate` of every block is fast or slow', async () => {
    for (const id of [XG18, IAQ_TH, IAQ_THC]) {
      const { blocks } = await loaded(id);

      expect(blocks.length, id).toBeGreaterThan(0);
      for (const { rate } of blocks) expect(['fast', 'slow'], id).toContain(rate);
    }
  });
});

const EXTENSIONS = ['modbus/unipi/xs11', 'modbus/unipi/xs51'];

/** The definition of an id, resolved with the `unipi.*` types. */
async function definition(id: string): Promise<ResolvedDefinition> {
  const resolved = resolveDefinition(await loaded(id), await deviceTypes());
  if (!resolved.ok) throw new Error(`${id}: ${JSON.stringify(resolved.issues)}`);
  return resolved.value;
}

/** The channels of one kind of the xS51. At least one. */
async function xs51(kind: string): Promise<readonly ResolvedChannel[]> {
  const found = (await definition('modbus/unipi/xs51')).features
    .filter((feature) => feature.kind === kind)
    .flatMap((feature) => feature.channels);
  expect(found.length).toBeGreaterThan(0);
  return found;
}

describe('the xS11 and xS51 definitions', () => {
  it('[38 §2] the manifest has `modbus/unipi/xs11` and `xs51`; each passes the guard and ships its file', async () => {
    const found = await plugins();

    for (const id of EXTENSIONS) {
      const plugin = found.find((each) => each.id === id);
      if (plugin === undefined) throw new Error(`no plugin ${id}`);
      const { file } = plugin.definition;
      expect(existsSync(`${ROOT}/${file}`), file).toBe(true);
      expect(MANIFEST.files).toContain(file.replace(/^\.\//, '').split('/')[0]);
    }
  });

  it('[38 §3] both load with no issue: `id`, `transport`, `vendor: unipi`', async () => {
    const definitions = await loadAll();

    for (const id of EXTENSIONS) {
      expect(definitions.find((def) => def.id === id)).toMatchObject({
        transport: 'modbus',
        vendor: 'unipi',
      });
    }
  });

  it('[38 §4] both resolve with the `unipi.*` types with no issue', async () => {
    for (const id of EXTENSIONS) await expect(definition(id)).resolves.toMatchObject({ id });
  });

  it('[38 §3.1] `handshake: unipi.handshake`, each with its census', async () => {
    const none = { di: 0, do: 0, ro: 0, ai: 0, ao: 0 };
    const xs11 = await definition('modbus/unipi/xs11');
    const other = await definition('modbus/unipi/xs51');

    expect([xs11.handshake, other.handshake]).toEqual(['unipi.handshake', 'unipi.handshake']);
    expect({ ...none, ...xs11.census }).toEqual({ ...none, di: 12, ro: 13 });
    expect({ ...none, ...other.census }).toEqual({ ...none, di: 4, ro: 5, ai: 4, ao: 4 });
  });

  it('[12 §11] the xS11 has the kinds of its board and no other', async () => {
    expect(channelCounts(await definition('modbus/unipi/xs11'))).toEqual({
      'unipi.di': 12,
      'unipi.ro': 13,
      'unipi.led': 3,
      'unipi.sectionWatchdog': 1,
      'unipi.info': 1,
    });
  });

  it('[12 §11] the xS51 has the kinds of its board and no other', async () => {
    expect(channelCounts(await definition('modbus/unipi/xs51'))).toEqual({
      'unipi.di': 4,
      'unipi.ro': 5,
      'unipi.led': 3,
      'unipi.ai': 4,
      'unipi.ao': 4,
      'unipi.sectionWatchdog': 1,
      'unipi.info': 1,
    });
  });

  it('[12 §11.1] every `unipi.di` of the xS11 and xS51 has `value`, `counter`, `debounce`, `directSwitch`', async () => {
    for (const id of EXTENSIONS) {
      const channels = (await definition(id)).features
        .filter((feature) => feature.kind === 'unipi.di')
        .flatMap((feature) => feature.channels);

      expect(channels.length, id).toBeGreaterThan(0);
      for (const { nn, fields } of channels) {
        const channel = `${id} DI ${String(nn)}`;
        expect(Object.keys(membersOf(fields['@'])), channel).toEqual(
          expect.arrayContaining(['value', 'counter']),
        );
        expect(fields['debounce'], channel).toBeDefined();
        expect(fields['directSwitch'], channel).toBeDefined();
        expect(Object.keys(membersOf(fields['directSwitch'])).sort(), channel).toEqual(
          DIRECT_SWITCH,
        );
      }
    }
  });

  it('[12 §11.1] `unipi.ai` of the xS51 offers six modes; both fields use one mode register', async () => {
    for (const channel of await xs51('unipi.ai')) expectAiModes(channel, SIX_MODES);
  });

  it('[12 §11.1] `unipi.ao` of the xS51 is `fixed` voltage10', async () => {
    for (const { fields } of await xs51('unipi.ao')) {
      expect(fields['@']).toMatchObject({ type: 'fixed', variant: 'voltage10' });
    }
  });

  it('[15 §10] the `rate` of every block of an extension is fast or slow', async () => {
    for (const id of EXTENSIONS) {
      const { blocks } = await definition(id);
      expect(blocks.length).toBeGreaterThan(0);
      for (const block of blocks) {
        expect(['fast', 'slow'], `${id} ${block.id}`).toContain(block.rate);
      }
    }
  });
});
