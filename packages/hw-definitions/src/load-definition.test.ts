import { join } from 'node:path';

import type { Issue } from '@kapsle/module-sdk';
import { FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { loadDefinition } from './load-definition.js';
import type { Loaded } from './loaded.js';
import type { UnresolvedDefinition } from './unresolved-definition.js';

type Doc = Record<string, unknown>;
type Path = Issue['path'];

const ID = 'custom/modbus/acme/wm-3f';

/** Loads `text` as the custom definition `id`. */
function loadText(text: string, id: string = ID): Promise<Loaded<UnresolvedDefinition>> {
  const path = `${join('/etc/kapsle/hw_definitions', id)}.yaml`;
  return loadDefinition(id, {
    plugins: new FakePluginRegistry(),
    configDir: '/etc/kapsle',
    readFile: (asked) =>
      asked === path ? Promise.resolve(text) : Promise.reject(new Error(`ENOENT: ${asked}`)),
  });
}

/** JSON is YAML. */
const load = (doc: Doc): Promise<Loaded<UnresolvedDefinition>> => loadText(JSON.stringify(doc));

const BLOCK = { id: 'io', type: 'holdingReg', start: 0, count: 3, rate: 'fast' };
const GROUP = { id: 'di', label: { en: 'Digital inputs' } };
const FEATURE = { kind: 'acme.di', count: 2, group: 'di' };

/** A valid definition with `changes` applied. A key set to `undefined` is left out. */
function doc(changes: Doc = {}): Doc {
  return {
    schema: 1,
    id: ID,
    transport: 'modbus',
    vendor: 'acme',
    device: 'wm-3f',
    name: 'Water meter',
    handshake: 'acme.handshake',
    identifies: { models: ['WM'], boardCodes: ['0A'], minFirmware: 1 },
    census: { di: 2 },
    blocks: [BLOCK],
    groups: [GROUP],
    features: [FEATURE],
    ...changes,
  };
}

async function valueOf(
  loading: Promise<Loaded<UnresolvedDefinition>>,
): Promise<UnresolvedDefinition> {
  const result = await loading;
  if (!result.ok) throw new Error(`rejected: ${JSON.stringify(result.issues)}`);
  return result.value;
}

async function issuesOf(loading: Promise<Loaded<UnresolvedDefinition>>): Promise<readonly Issue[]> {
  const result = await loading;
  if (result.ok) throw new Error('accepted');
  return result.issues;
}

const shape = (code: Issue['code'], ...path: Path): unknown =>
  expect.objectContaining({ code, path });

const rule = (name: string, ...path: Path): unknown =>
  expect.objectContaining({ code: 'rule', rule: name, path });

/** The only issue is one of `rule` somewhere under `prefix`. */
async function expectRuleUnder(changes: Doc, name: string, prefix: Path): Promise<void> {
  const issues = await issuesOf(load(doc(changes)));
  expect(issues).toHaveLength(1);
  expect(issues[0]).toMatchObject({ code: 'rule', rule: name });
  expect(issues[0]?.path.slice(0, prefix.length)).toEqual(prefix);
}

function expectDeepFrozen(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  expect(Object.isFrozen(value)).toBe(true);
  for (const child of Object.values(value)) expectDeepFrozen(child);
}

const EXAMPLE = `
schema: 1
id: modbus/unipi/xs11
transport: modbus
vendor: unipi
device: xs11
name: Unipi Extension xS11
handshake: unipi.handshake
identifies: { models: [xS11], minFirmware: 0x0600 }
census: { di: 12, ro: 13, ai: 0, ao: 0 }

blocks:
  - { id: io,       type: holdingReg, start: 0,    count: 3,  rate: fast }
  - { id: counters, type: holdingReg, start: 3,    count: 24, rate: slow }
  - { id: config,   type: holdingReg, start: 1010, count: 12, rate: slow }

groups:
  - { id: di, label: { en: Digital inputs, cs: Digitální vstupy } }
  - { id: ro, label: { en: Relay outputs,  cs: Reléové výstupy } }

features:
  - kind: unipi.di
    count: 12
    group: di
    label: "DI{unit}.{n}"
    value:    { holdingReg: { addr: 0, encoding: bool, bitOffset: 0 }, coil: { addr: 13 } }
    counter:  { holdingReg: { addr: 3, encoding: uint32 } }
    debounce: { holdingReg: { addr: 1010, encoding: uint16 }, scale: 0.1 }   # 100 µs steps → ms
  - kind: unipi.ro
    count: 13
    group: ro
    label: "RO{unit}.{n}"
    value: { holdingReg: { addr: 1, encoding: bool, bitOffset: 0 }, coil: { addr: 0 } }
`;

describe('file and header', () => {
  it('[38 §3] the example loads with header, blocks, groups and features as written', async () => {
    const path = '/opt/unipi/xs11.yaml';
    const plugins = new FakePluginRegistry().add(
      'hw-definition',
      'modbus/unipi/xs11',
      { meta: { label: { en: 'xS11' } }, file: 'xs11.yaml' },
      { forms: {}, package: '@kapsle/unipi', version: '1.0.0', root: '/opt/unipi' },
    );

    const value = await valueOf(
      loadDefinition('modbus/unipi/xs11', {
        plugins,
        configDir: '/etc/kapsle',
        readFile: (asked) =>
          asked === path ? Promise.resolve(EXAMPLE) : Promise.reject(new Error('ENOENT')),
      }),
    );

    expect(value).toEqual({
      id: 'modbus/unipi/xs11',
      transport: 'modbus',
      vendor: 'unipi',
      device: 'xs11',
      name: 'Unipi Extension xS11',
      handshake: 'unipi.handshake',
      identifies: { models: ['xS11'], minFirmware: 0x0600 },
      census: { di: 12, ro: 13, ai: 0, ao: 0 },
      blocks: [
        { id: 'io', type: 'holdingReg', start: 0, count: 3, rate: 'fast' },
        { id: 'counters', type: 'holdingReg', start: 3, count: 24, rate: 'slow' },
        { id: 'config', type: 'holdingReg', start: 1010, count: 12, rate: 'slow' },
      ],
      groups: [
        { id: 'di', label: { en: 'Digital inputs', cs: 'Digitální vstupy' } },
        { id: 'ro', label: { en: 'Relay outputs', cs: 'Reléové výstupy' } },
      ],
      features: [
        {
          kind: 'unipi.di',
          count: 12,
          group: 'di',
          label: 'DI{unit}.{n}',
          value: {
            holdingReg: { addr: 0, encoding: 'bool', bitOffset: 0 },
            coil: { addr: 13 },
          },
          counter: { holdingReg: { addr: 3, encoding: 'uint32' } },
          debounce: { holdingReg: { addr: 1010, encoding: 'uint16' }, scale: 0.1 },
        },
        {
          kind: 'unipi.ro',
          count: 13,
          group: 'ro',
          label: 'RO{unit}.{n}',
          value: {
            holdingReg: { addr: 1, encoding: 'bool', bitOffset: 0 },
            coil: { addr: 0 },
          },
        },
      ],
    });
  });

  it('[38 §3.1] `identifies`, `census`, `groups` and `provenance` may be left out', async () => {
    const value = await valueOf(
      load(
        doc({
          identifies: undefined,
          census: undefined,
          groups: undefined,
          features: [{ kind: 'acme.di', count: 1 }],
        }),
      ),
    );

    expect(value.identifies).toEqual({});
    expect(value.groups).toEqual([]);
    expect(value).not.toHaveProperty('census');
  });

  it('[38 §3.1] `handshake: none` is accepted', async () => {
    const value = await valueOf(load(doc({ handshake: 'none' })));

    expect(value.handshake).toBe('none');
  });

  it('[38 §3.1] any key inside `provenance` is accepted', async () => {
    const provenance = { source: 'datasheet', nested: { rev: 3, pages: [1, 2] } };

    const result = await load(doc({ provenance }));

    expect(result.ok).toBe(true);
  });

  it.each([
    'schema',
    'id',
    'transport',
    'vendor',
    'device',
    'name',
    'handshake',
    'blocks',
    'features',
  ])('[38 §3.1] a file without `%s` is `required`', async (key) => {
    const issues = await issuesOf(load(doc({ [key]: undefined })));

    expect(issues).toContainEqual(shape('required', key));
  });

  it.each<[string, Doc, Path]>([
    ['the header', { extra: 1 }, ['extra']],
    ['a block', { blocks: [{ ...BLOCK, extra: 1 }] }, ['blocks', 0, 'extra']],
    ['a group', { groups: [{ ...GROUP, extra: 1 }] }, ['groups', 0, 'extra']],
    ['`identifies`', { identifies: { extra: 1 } }, ['identifies', 'extra']],
    ['`census`', { census: { extra: 1 } }, ['census', 'extra']],
  ])('[38 §3.1] an unknown key in %s is `unknown-field`', async (_where, changes, path) => {
    const issues = await issuesOf(load(doc(changes)));

    expect(issues).toEqual([shape('unknown-field', ...path)]);
  });

  it.each<[string, Doc, Path]>([
    ['name', { name: 5 }, ['name']],
    ['vendor', { vendor: ['acme'] }, ['vendor']],
    ['handshake', { handshake: false }, ['handshake']],
    ['blocks', { blocks: 'io' }, ['blocks']],
    ['features', { features: {}, groups: [] }, ['features']],
    ['block start', { blocks: [{ ...BLOCK, start: '0' }] }, ['blocks', 0, 'start']],
    ['feature count', { features: [{ ...FEATURE, count: 'two' }] }, ['features', 0, 'count']],
    ['minFirmware', { identifies: { minFirmware: 'new' } }, ['identifies', 'minFirmware']],
    ['census count', { census: { di: 'two' } }, ['census', 'di']],
  ])('[38 §3.1] a wrong type of %s is `type`', async (_what, changes, path) => {
    const issues = await issuesOf(load(doc(changes)));

    expect(issues).toEqual([shape('type', ...path)]);
  });

  it('[38 §3.1] `schema` other than 1 is rejected', async () => {
    const issues = await issuesOf(load(doc({ schema: 2 })));

    expect(issues).toEqual([expect.objectContaining({ path: ['schema'] })]);
  });

  it.each(['1', '123', 'GG'])('[38 §3.1] the board code `%s` is rejected', async (code) => {
    const issues = await issuesOf(load(doc({ identifies: { boardCodes: [code] } })));

    expect(issues).toEqual([expect.objectContaining({ path: ['identifies', 'boardCodes', 0] })]);
  });
});

describe('blocks and features', () => {
  it('[38 §3.2] an unknown block `type` is rejected', async () => {
    const issues = await issuesOf(load(doc({ blocks: [{ ...BLOCK, type: 'register' }] })));

    expect(issues).toEqual([expect.objectContaining({ path: ['blocks', 0, 'type'] })]);
  });

  it.each(['id', 'type', 'start', 'count', 'rate'])(
    '[38 §3.2] a block without `%s` is `required`',
    async (key) => {
      const issues = await issuesOf(load(doc({ blocks: [{ ...BLOCK, [key]: undefined }] })));

      expect(issues).toContainEqual(shape('required', 'blocks', 0, key));
    },
  );

  it.each([
    ['holdingReg', 125],
    ['inputReg', 125],
    ['coil', 2000],
    ['discreteInput', 2000],
  ])('[38 §3.2] a `%s` block of %i is accepted', async (type, count) => {
    const value = await valueOf(load(doc({ blocks: [{ ...BLOCK, type, count }] })));

    expect(value.blocks).toEqual([{ ...BLOCK, type, count }]);
  });

  it('[38 §3.2] adjacent blocks, and equal ranges in different spaces, are accepted', async () => {
    const blocks = [
      BLOCK,
      { ...BLOCK, id: 'next', start: 3 },
      { ...BLOCK, id: 'input', type: 'inputReg' },
      { ...BLOCK, id: 'coils', type: 'coil' },
      { ...BLOCK, id: 'inputs', type: 'discreteInput' },
    ];

    const value = await valueOf(load(doc({ blocks })));

    expect(value.blocks).toEqual(blocks);
  });

  it.each(['kind', 'count'])('[38 §3.3] a feature without `%s` is `required`', async (key) => {
    const issues = await issuesOf(load(doc({ features: [{ ...FEATURE, [key]: undefined }] })));

    expect(issues).toContainEqual(shape('required', 'features', 0, key));
  });

  it.each([0, -1])('[38 §3.3] a feature `count` of %i is rejected', async (count) => {
    const issues = await issuesOf(load(doc({ features: [{ ...FEATURE, count }] })));

    expect(issues).toEqual([expect.objectContaining({ path: ['features', 0, 'count'] })]);
  });
});

describe('load checks', () => {
  it('[38 §7] a file that is not YAML is `hw.yaml`', async () => {
    const issues = await issuesOf(loadText('schema: 1\nid: [unclosed\n'));

    expect(issues).toEqual([rule('hw.yaml')]);
  });

  it('[38 §7] another `id` is `hw.id`', async () => {
    const issues = await issuesOf(load(doc({ id: 'custom/modbus/acme/other' })));

    expect(issues).toEqual([rule('hw.id', 'id')]);
  });

  it('[38 §7] another `transport` is `hw.id`', async () => {
    const issues = await issuesOf(load(doc({ transport: 'onewire' })));

    expect(issues).toContainEqual(rule('hw.id', 'transport'));
  });

  it('[38 §7] a kind without a dot is `hw.kind`', async () => {
    const issues = await issuesOf(load(doc({ features: [{ ...FEATURE, kind: 'di' }] })));

    expect(issues).toEqual([rule('hw.kind', 'features', 0, 'kind')]);
  });

  it.each<[string, Doc]>([
    ['is not declared', {}],
    ['is named in a file without `groups`', { groups: undefined }],
  ])('[38 §7] a group that %s is `hw.group`', async (_case, changes) => {
    const features = [{ ...FEATURE, group: 'ro' }];

    const issues = await issuesOf(load(doc({ ...changes, features })));

    expect(issues).toEqual([rule('hw.group', 'features', 0, 'group')]);
  });

  it.each<[string, Doc]>([
    ['fewer `labels` than `count`', { labels: ['A'] }],
    ['more `labels` than `count`', { labels: ['A', 'B', 'C'] }],
    ['`label` together with `labels`', { label: 'DI{n}', labels: ['A', 'B'] }],
  ])('[38 §7] %s is `hw.label`', async (_case, labels) => {
    await expectRuleUnder({ features: [{ ...FEATURE, ...labels }] }, 'hw.label', ['features', 0]);
  });

  it('[38 §7] overlapping blocks of one type are `hw.block`', async () => {
    const blocks = [BLOCK, { ...BLOCK, id: 'more', start: 2 }];

    await expectRuleUnder({ blocks }, 'hw.block', ['blocks', 1]);
  });

  it.each([
    ['holdingReg', 126],
    ['inputReg', 126],
    ['coil', 2001],
    ['discreteInput', 2001],
  ])('[38 §7] a `%s` block of %i is `hw.block`', async (type, count) => {
    await expectRuleUnder({ blocks: [{ ...BLOCK, type, count }] }, 'hw.block', ['blocks', 0]);
  });

  it('[38 §3.2] `start: 65500, count: 100` is `hw.block`', async () => {
    const blocks = [{ ...BLOCK, start: 65500, count: 100 }];

    await expectRuleUnder({ blocks }, 'hw.block', ['blocks', 0]);
  });

  it.each(['holdingReg', 'inputReg', 'coil', 'discreteInput'])(
    '[38 §7] a `%s` block whose last address is 65535 loads',
    async (type) => {
      const block = { ...BLOCK, type, start: 65526, count: 10 };

      const value = await valueOf(load(doc({ blocks: [block] })));

      expect(value.blocks).toEqual([block]);
    },
  );

  it.each(['holdingReg', 'inputReg'])(
    '[38 §7] a `%s` block that ends one register past 65535 is `hw.block`',
    async (type) => {
      const blocks = [{ ...BLOCK, type, start: 65527, count: 10 }];

      await expectRuleUnder({ blocks }, 'hw.block', ['blocks', 0]);
    },
  );

  it.each(['coil', 'discreteInput'])(
    '[38 §7] a `%s` block that ends one bit past 65535 is `hw.block`',
    async (type) => {
      const blocks = [{ ...BLOCK, type, start: 65527, count: 10 }];

      await expectRuleUnder({ blocks }, 'hw.block', ['blocks', 0]);
    },
  );

  it('[38 §3.2] a block that starts past 65535 is `hw.block`', async () => {
    const blocks = [{ ...BLOCK, start: 65536, count: 1 }];

    await expectRuleUnder({ blocks }, 'hw.block', ['blocks', 0]);
  });

  it('[38 §6] a later block past the end is reported under its own index', async () => {
    const blocks = [BLOCK, { ...BLOCK, id: 'far', start: 65500, count: 100 }];

    await expectRuleUnder({ blocks }, 'hw.block', ['blocks', 1]);
  });

  it('[38 §7] a repeated block id is `hw.block`', async () => {
    const blocks = [BLOCK, { ...BLOCK, start: 100 }];

    await expectRuleUnder({ blocks }, 'hw.block', ['blocks', 1]);
  });

  it('[38 §7] two faults in one file give two issues', async () => {
    const features = [{ ...FEATURE, kind: 'di', group: 'ro' }];

    const issues = await issuesOf(load(doc({ features })));

    expect(issues).toHaveLength(2);
    expect(issues).toContainEqual(rule('hw.kind', 'features', 0, 'kind'));
    expect(issues).toContainEqual(rule('hw.group', 'features', 0, 'group'));
  });

  it('[38 §7] a shape fault and a rule fault are reported together', async () => {
    const issues = await issuesOf(load(doc({ name: undefined, id: 'custom/modbus/acme/other' })));

    expect(issues).toHaveLength(2);
    expect(issues).toContainEqual(shape('required', 'name'));
    expect(issues).toContainEqual(rule('hw.id', 'id'));
  });

  it('[38 §7] two loads of one file give two equal, frozen objects', async () => {
    const file = doc({ features: [{ ...FEATURE, value: { coil: { addr: 0 } } }] });

    const first = await valueOf(load(file));
    const second = await valueOf(load(file));

    expect(second).toEqual(first);
    expect(second).not.toBe(first);
    expect(second.blocks[0]).not.toBe(first.blocks[0]);
    expect(second.features[0]).not.toBe(first.features[0]);
    expectDeepFrozen(first);
    expectDeepFrozen(second);
  });
});
