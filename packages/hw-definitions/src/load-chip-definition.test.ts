import { join } from 'node:path';

import type { Issue } from '@kapsle/module-sdk';
import { FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { describe, expect, it, vi } from 'vitest';

import type { ChipDefinition } from './chip-definition.js';
import { loadChipDefinition } from './load-chip-definition.js';
import { loadDefinition } from './load-definition.js';
import type { Loaded } from './loaded.js';
import type { LoaderDeps } from './loader-deps.js';

type Doc = Record<string, unknown>;
type Path = Issue['path'];

const CONFIG_DIR = '/etc/kapsle';
const ROOT = '/opt/plugins/acme';
const ID = 'onewire/acme/th-1';
const CUSTOM_ID = `custom/${ID}`;

const customPath = (id: string): string => `${join(CONFIG_DIR, 'hw_definitions', id)}.yaml`;

function registry(id: string): FakePluginRegistry {
  return new FakePluginRegistry().add(
    'hw-definition',
    id,
    { meta: { label: { en: 'Chip' } }, file: './definitions/chip.yaml' },
    { forms: {}, package: '@kapsle/driver-acme', version: '1.0.0', root: ROOT },
  );
}

/** A fake `readFile` over a set of files; any other path is missing. */
function files(content: Readonly<Record<string, string>>) {
  return vi.fn((path: string): Promise<string> => {
    const text = content[path];
    if (text !== undefined) return Promise.resolve(text);
    return Promise.reject(Object.assign(new Error(`ENOENT: ${path}`), { code: 'ENOENT' }));
  });
}

function deps(plugins: FakePluginRegistry, readFile: LoaderDeps['readFile']): LoaderDeps {
  return { plugins, configDir: CONFIG_DIR, readFile };
}

/** Loads `text` as the custom definition `id`. */
async function loadText(text: string, id: string = CUSTOM_ID): Promise<Loaded<ChipDefinition>> {
  const readFile = files({ [customPath(id)]: text });
  return loadChipDefinition(id, deps(new FakePluginRegistry(), readFile));
}

const FEATURE = { kind: 'sensor.temp', attribute: 'temperature' };
const HUMIDITY = { kind: 'sensor.humidity', attribute: 'humidity' };

/** A valid chip file with `changes` applied. A key set to `undefined` is left out. */
function doc(changes: Doc = {}): Doc {
  return {
    schema: 1,
    id: CUSTOM_ID,
    transport: 'onewire',
    vendor: 'acme',
    device: 'th-1',
    name: 'Thermometer',
    identifies: { familyCode: '28' },
    features: [FEATURE],
    ...changes,
  };
}

/** JSON is YAML. */
const load = (document: Doc): Promise<Loaded<ChipDefinition>> => loadText(JSON.stringify(document));

async function valueOf(loading: Promise<Loaded<ChipDefinition>>): Promise<ChipDefinition> {
  const result = await loading;
  if (!result.ok) throw new Error(`rejected: ${JSON.stringify(result.issues)}`);
  return result.value;
}

async function issuesOf(loading: Promise<Loaded<unknown>>): Promise<readonly Issue[]> {
  const result = await loading;
  if (result.ok) throw new Error('accepted');
  return result.issues;
}

const shape = (code: Issue['code'], ...path: Path): unknown =>
  expect.objectContaining({ code, path });

const rule = (name: string, ...path: Path): unknown =>
  expect.objectContaining({ code: 'rule', rule: name, path });

function expectDeepFrozen(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  expect(Object.isFrozen(value)).toBe(true);
  for (const child of Object.values(value)) expectDeepFrozen(child);
}

/** The two files of 16 §4. */
const DS18B20 = `
schema: 1
id: onewire/dallas/ds18b20
transport: onewire
vendor: dallas
device: ds18b20
name: "Dallas DS18B20 digital thermometer"

identifies:
  familyCode: "28"

features:
  - kind: sensor.temp
    attribute: temperature
`;

const DS2438 = `
schema: 1
id: onewire/maxim/ds2438
transport: onewire
vendor: maxim
device: ds2438
name: "Maxim DS2438 multi-value sensor"

identifies:
  familyCode: "26"

features:
  - kind: sensor.temp
    attribute: temperature
  - kind: sensor.voltage
    attribute: VDD
  - kind: sensor.voltage
    attribute: VAD
  - kind: sensor.voltage
    attribute: vis
  - kind: sensor.humidity
    attribute: HIH4000/humidity
    disabled: true
  - kind: sensor.humidity
    attribute: HIH5030/humidity
    disabled: true
  - kind: sensor.humidity
    attribute: HTM1735/humidity
    disabled: true
  - kind: sensor.humidity
    attribute: DATANAB/humidity
    disabled: true
  - kind: sensor.humidity
    attribute: humidity
    disabled: true
`;

const on = (kind: string, attribute: string) => ({ kind, attribute, disabled: false });
const off = (kind: string, attribute: string) => ({ kind, attribute, disabled: true });

const EXAMPLES: readonly (readonly [string, string, ChipDefinition])[] = [
  [
    'onewire/dallas/ds18b20',
    DS18B20,
    {
      id: 'onewire/dallas/ds18b20',
      transport: 'onewire',
      vendor: 'dallas',
      device: 'ds18b20',
      name: 'Dallas DS18B20 digital thermometer',
      identifies: { familyCode: '28' },
      features: [on('sensor.temp', 'temperature')],
    },
  ],
  [
    'onewire/maxim/ds2438',
    DS2438,
    {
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
    },
  ],
];

describe('loadChipDefinition: files and lookup', () => {
  it.each(EXAMPLES)('[38 §7] `%s` of 16 §4 loads from a plugin', async (id, text, expected) => {
    const readFile = files({ [join(ROOT, 'definitions', 'chip.yaml')]: text });

    const value = await valueOf(loadChipDefinition(id, deps(registry(id), readFile)));

    expect(value).toEqual(expected);
  });

  it.each(EXAMPLES)(
    '[38 §7] `%s` of 16 §4 loads from a `custom/` id',
    async (id, text, expected) => {
      const custom = `custom/${id}`;

      const value = await valueOf(loadText(text.replace(`id: ${id}`, `id: ${custom}`), custom));

      expect(value).toEqual({ ...expected, id: custom });
    },
  );

  it('[38 §5] `disabled` is false when not written, and as written otherwise', async () => {
    const features = [
      FEATURE,
      { ...HUMIDITY, disabled: true },
      { kind: 'sensor.voltage', attribute: 'VDD', disabled: false },
    ];

    const value = await valueOf(load(doc({ features })));

    expect(value.features.map(({ disabled }) => disabled)).toEqual([false, true, false]);
  });

  it('[38 §3.1] any `provenance` is accepted and is no part of the result', async () => {
    const provenance = { source: 'datasheet', nested: { rev: 3, pages: [1, 2] } };

    const value = await valueOf(load(doc({ provenance })));

    expect(value).not.toHaveProperty('provenance');
  });

  it('[38 §7] `familyCode: "1d"` gives `1D`', async () => {
    const value = await valueOf(load(doc({ identifies: { familyCode: '1d' } })));

    expect(value.identifies).toEqual({ familyCode: '1D' });
  });

  it('[38 §7] a `custom/` id reads under configDir and asks no plugin', async () => {
    const plugins = registry(CUSTOM_ID);
    const asked = [
      vi.spyOn(plugins, 'has'),
      vi.spyOn(plugins, 'resolve'),
      vi.spyOn(plugins, 'locate'),
    ];
    const readFile = files({ [customPath(CUSTOM_ID)]: JSON.stringify(doc()) });

    const result = await loadChipDefinition(CUSTOM_ID, deps(plugins, readFile));

    expect(result).toMatchObject({ ok: true, value: { id: CUSTOM_ID } });
    expect(readFile.mock.calls).toEqual([[customPath(CUSTOM_ID)]]);
    for (const spy of asked) expect(spy).not.toHaveBeenCalled();
  });

  it('[38 §7] another id asks the registry and reads under the package root', async () => {
    const plugins = registry(ID);
    const path = join(ROOT, 'definitions', 'chip.yaml');
    const readFile = files({ [path]: JSON.stringify(doc({ id: ID })) });

    const result = await loadChipDefinition(ID, deps(plugins, readFile));

    expect(result).toMatchObject({ ok: true, value: { id: ID } });
    expect(plugins.loads).toEqual([['hw-definition', ID]]);
    expect(readFile.mock.calls).toEqual([[path]]);
  });

  it.each(['onewire/../th-1', '../acme/th-1', 'custom/onewire/acme/../../../secret'])(
    '[38 §7] the id `%s` with `..` is rejected, nothing is read',
    async (id) => {
      const plugins = registry(id);
      const has = vi.spyOn(plugins, 'has');
      const readFile = vi.fn(() => Promise.resolve(JSON.stringify(doc({ id }))));

      const result = await loadChipDefinition(id, deps(plugins, readFile));

      expect(result.ok).toBe(false);
      expect(has).not.toHaveBeenCalled();
      expect(plugins.loads).toEqual([]);
      expect(readFile).not.toHaveBeenCalled();
    },
  );

  it.each([
    ['an id with no plugin', ID],
    ['a `custom/` id with no file', CUSTOM_ID],
  ])('[38 §7] %s is `hw.not-found`', async (_case, id) => {
    const loading = loadChipDefinition(id, deps(new FakePluginRegistry(), files({})));

    expect(await issuesOf(loading)).toEqual([rule('hw.not-found')]);
  });

  it.each([ID, CUSTOM_ID])(
    '[38 §7] a read error other than a missing file rejects: `%s`',
    async (id) => {
      const error = Object.assign(new Error('EACCES: permission denied'), { code: 'EACCES' });
      const readFile = vi.fn(() => Promise.reject(error));

      await expect(loadChipDefinition(id, deps(registry(id), readFile))).rejects.toBe(error);
      expect(readFile).toHaveBeenCalledOnce();
    },
  );

  it('[38 §7] two loads of one file give two equal, frozen objects', async () => {
    const first = await valueOf(load(doc()));
    const second = await valueOf(load(doc()));

    expect(second).toEqual(first);
    expect(second).not.toBe(first);
    expect(second.identifies).not.toBe(first.identifies);
    expect(second.features[0]).not.toBe(first.features[0]);
    expectDeepFrozen(first);
    expectDeepFrozen(second);
  });
});

describe('loadChipDefinition: load checks', () => {
  it('[38 §7] a file that is not YAML is `hw.yaml`', async () => {
    const issues = await issuesOf(loadText('schema: 1\nid: [unclosed\n'));

    expect(issues).toEqual([rule('hw.yaml')]);
  });

  it('[38 §7] another `id` is `hw.id`', async () => {
    const issues = await issuesOf(load(doc({ id: 'custom/onewire/acme/other' })));

    expect(issues).toEqual([rule('hw.id', 'id')]);
  });

  it('[38 §7] another `transport` is `hw.id`', async () => {
    const issues = await issuesOf(load(doc({ transport: 'modbus' })));

    expect(issues).toContainEqual(rule('hw.id', 'transport'));
  });

  it('[38 §7] a kind without a dot is `hw.kind`', async () => {
    const issues = await issuesOf(load(doc({ features: [{ ...FEATURE, kind: 'temp' }] })));

    expect(issues).toEqual([rule('hw.kind', 'features', 0, 'kind')]);
  });

  it('[38 §7] an `attribute` of two features is `hw.attribute`', async () => {
    const features = [FEATURE, { ...HUMIDITY, attribute: FEATURE.attribute }];

    const issues = await issuesOf(load(doc({ features })));

    expect(issues).toHaveLength(1);
    expect(issues[0]).toMatchObject({ code: 'rule', rule: 'hw.attribute' });
    expect(issues[0]?.path.slice(0, 2)).toEqual(['features', 1]);
  });

  it('[38 §7] two faults in one file give two issues', async () => {
    const features = [{ ...FEATURE, kind: 'temp' }];

    const issues = await issuesOf(load(doc({ id: 'custom/onewire/acme/other', features })));

    expect(issues).toHaveLength(2);
    expect(issues).toContainEqual(rule('hw.id', 'id'));
    expect(issues).toContainEqual(rule('hw.kind', 'features', 0, 'kind'));
  });

  it('[38 §7] a missing `familyCode` is `required`', async () => {
    const issues = await issuesOf(load(doc({ identifies: {} })));

    expect(issues).toEqual([shape('required', 'identifies', 'familyCode')]);
  });

  it.each<[unknown]>([['1'], ['123'], ['GG'], [28]])(
    '[38 §7] the `familyCode` %j is `type`',
    async (familyCode) => {
      const issues = await issuesOf(load(doc({ identifies: { familyCode } })));

      expect(issues).toEqual([shape('type', 'identifies', 'familyCode')]);
    },
  );

  it.each(['schema', 'id', 'transport', 'vendor', 'device', 'name', 'identifies', 'features'])(
    '[38 §3.1] a file without `%s` is `required`',
    async (key) => {
      const issues = await issuesOf(load(doc({ [key]: undefined })));

      expect(issues).toContainEqual(shape('required', key));
    },
  );

  it.each(['kind', 'attribute'])('[38 §3.3] a feature without `%s` is `required`', async (key) => {
    const issues = await issuesOf(load(doc({ features: [{ ...FEATURE, [key]: undefined }] })));

    expect(issues).toContainEqual(shape('required', 'features', 0, key));
  });

  const identifies = (more: Doc): Doc => ({ identifies: { familyCode: '28', ...more } });
  const feature = (more: Doc): Doc => ({ features: [{ ...FEATURE, ...more }] });

  it.each<[string, Doc, Path]>([
    ['`handshake`', { handshake: 'none' }, ['handshake']],
    ['`blocks`', { blocks: [] }, ['blocks']],
    ["a feature's `count`", feature({ count: 1 }), ['features', 0, 'count']],
  ])('[38 §7] %s is `unknown-field`', async (_what, changes, path) => {
    const issues = await issuesOf(load(doc(changes)));

    expect(issues).toEqual([shape('unknown-field', ...path)]);
  });

  it.each<[string, Doc, Path]>([
    ['`census`', { census: {} }, ['census']],
    ['`groups`', { groups: [] }, ['groups']],
    ['`identifies.models`', identifies({ models: ['A'] }), ['identifies', 'models']],
    ['`identifies.boardCodes`', identifies({ boardCodes: ['0A'] }), ['identifies', 'boardCodes']],
    ['`identifies.hardwareId`', identifies({ hardwareId: 1 }), ['identifies', 'hardwareId']],
    ['`identifies.minFirmware`', identifies({ minFirmware: 1 }), ['identifies', 'minFirmware']],
    ["a feature's `group`", feature({ group: 'a' }), ['features', 0, 'group']],
    ["a feature's `label`", feature({ label: 'T' }), ['features', 0, 'label']],
    ['another key of the header', { extra: 1 }, ['extra']],
    ['another key of `identifies`', identifies({ extra: 1 }), ['identifies', 'extra']],
    ['another key of a feature', feature({ extra: 1 }), ['features', 0, 'extra']],
  ])('[38 §3.1] %s is `unknown-field`', async (_what, changes, path) => {
    const issues = await issuesOf(load(doc(changes)));

    expect(issues).toEqual([shape('unknown-field', ...path)]);
  });
});

describe('a file of the other transport', () => {
  it('[38 §7] a Modbus file: `loadChipDefinition` reports `type` at `transport`', async () => {
    const id = 'custom/modbus/acme/wm-3f';
    const modbus = {
      schema: 1,
      id,
      transport: 'modbus',
      vendor: 'acme',
      device: 'wm-3f',
      name: 'Water meter',
      handshake: 'none',
      blocks: [],
      features: [],
    };

    const issues = await issuesOf(loadText(JSON.stringify(modbus), id));

    expect(issues).toContainEqual(shape('type', 'transport'));
  });

  it('[38 §7] a 1-Wire file: `loadDefinition` reports `type` at `transport`', async () => {
    const readFile = files({ [customPath(CUSTOM_ID)]: JSON.stringify(doc()) });

    const loading = loadDefinition(CUSTOM_ID, deps(new FakePluginRegistry(), readFile));

    expect(await issuesOf(loading)).toContainEqual(shape('type', 'transport'));
  });
});
