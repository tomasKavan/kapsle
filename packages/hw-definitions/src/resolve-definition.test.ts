import { channel, device, reading, Values } from '@kapsle/module-sdk';
import { FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { loadDefinition } from './load-definition.js';
import { resolveDefinition } from './resolve-definition.js';
import type { ResolvedDefinition } from './resolved-definition.js';
import type { UnresolvedDefinition } from './unresolved-definition.js';

type Types = Parameters<typeof resolveDefinition>[1];
type Type = Types extends ReadonlyMap<string, infer T> ? T : never;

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

const EXAMPLE_TYPES: Types = new Map<string, Type>([
  [
    'unipi.di',
    device('unipi.di', {
      '@': reading(Values.struct({ value: Values.bool(), counter: Values.uint32() })),
      debounce: channel(Values.uint16({ unit: 'ms' })),
    }),
  ],
  ['unipi.ro', device('unipi.ro', { '@': channel(Values.bool()) })],
]);

const TYPES: Types = new Map([
  ['acme.a', device('acme.a', { '@': reading(Values.uint16()) })],
  ['acme.b', device('acme.b', { '@': reading(Values.uint16()) })],
]);

const VALUE = { holdingReg: { addr: 0, encoding: 'uint16' } };

/** A plain, unfrozen definition with `changes` applied. */
function definition(changes: Partial<UnresolvedDefinition> = {}): UnresolvedDefinition {
  return {
    id: 'custom/modbus/acme/wm',
    transport: 'modbus',
    vendor: 'acme',
    device: 'wm',
    name: 'Water meter',
    handshake: 'none',
    identifies: { models: ['WM'], minFirmware: 1 },
    blocks: [{ id: 'io', type: 'holdingReg', start: 0, count: 100, rate: 'fast' }],
    groups: [{ id: 'g', label: { en: 'Group' } }],
    features: [{ kind: 'acme.a', count: 1, value: VALUE }],
    ...changes,
  };
}

function resolved(def: UnresolvedDefinition, types: Types = TYPES): ResolvedDefinition {
  const result = resolveDefinition(def, types);
  if (!result.ok) throw new Error(`rejected: ${JSON.stringify(result.issues)}`);
  return result.value;
}

function expectDeepFrozen(value: unknown): void {
  if (typeof value !== 'object' || value === null) return;
  expect(Object.isFrozen(value)).toBe(true);
  for (const child of Object.values(value)) expectDeepFrozen(child);
}

describe('result', () => {
  it('[38 §3] the example of §3 loads and resolves', async () => {
    const loaded = await loadDefinition('modbus/unipi/xs11', {
      plugins: new FakePluginRegistry().add(
        'hw-definition',
        'modbus/unipi/xs11',
        { meta: { label: { en: 'xS11' } }, file: 'xs11.yaml' },
        { forms: {}, package: '@kapsle/unipi', version: '1.0.0', root: '/opt/unipi' },
      ),
      configDir: '/etc/kapsle',
      readFile: () => Promise.resolve(EXAMPLE),
    });
    if (!loaded.ok) throw new Error(`not loaded: ${JSON.stringify(loaded.issues)}`);

    const value = resolved(loaded.value, EXAMPLE_TYPES);

    const [di, ro] = value.features;
    expect(value.features).toHaveLength(2);
    expect(di?.channels).toHaveLength(12);
    expect(ro?.channels).toHaveLength(13);
    expect(di?.channels[11]).toMatchObject({
      nn: 12,
      label: 'DI{unit}.12',
      fields: {
        '@': {
          type: 'struct',
          members: {
            value: { type: 'value', read: { space: 'holdingReg', addr: 0, bitOffset: 11 } },
            counter: { type: 'value', read: { addr: 25, encoding: 'uint32', blockId: 'counters' } },
          },
        },
        debounce: {
          type: 'value',
          read: { addr: 1021, scale: 0.1, integer: true, blockId: 'config' },
          write: { space: 'holdingReg', addr: 1021, scale: 0.1 },
        },
      },
    });
    expect(ro?.channels[12]).toMatchObject({
      nn: 13,
      label: 'RO{unit}.13',
      fields: {
        '@': {
          type: 'value',
          read: { space: 'holdingReg', addr: 1, bitOffset: 12, blockId: 'io' },
          write: { space: 'coil', addr: 12, encoding: 'bool' },
        },
      },
    });
  });

  it('[38 §5] header, blocks and groups are carried over; a feature keeps `kind` and `group`', () => {
    const def = definition({
      census: { di: 1 },
      features: [
        { kind: 'acme.a', count: 1, group: 'g', value: VALUE },
        { kind: 'acme.b', count: 1, value: VALUE },
      ],
    });

    const { features, ...header } = resolved(def);

    expect({ ...header, features: def.features }).toEqual(def);
    expect(features.map((feature) => feature.kind)).toEqual(['acme.a', 'acme.b']);
    expect(features[0]?.group).toBe('g');
    expect(features[1]).not.toHaveProperty('group');
  });

  it('[38 §5] a definition without `census` resolves without one', () => {
    expect(resolved(definition())).not.toHaveProperty('census');
  });

  it('[38 §5] `nn` counts per kind across features, in file order (12 §4)', () => {
    const def = definition({
      features: [
        { kind: 'acme.a', count: 2, value: VALUE },
        { kind: 'acme.b', count: 1, value: VALUE },
        { kind: 'acme.a', count: 2, value: VALUE },
      ],
    });

    const numbers = resolved(def).features.map((feature) =>
      feature.channels.map((each) => each.nn),
    );

    expect(numbers).toEqual([[1, 2], [1], [3, 4]]);
  });

  it('[38 §5] `label` has `{n}` filled in with `nn`, and `{unit}` left', () => {
    const def = definition({
      features: [
        { kind: 'acme.a', count: 2, label: 'DI{unit}.{n}', value: VALUE },
        { kind: 'acme.a', count: 1, label: 'DI{unit}.{n}', value: VALUE },
      ],
    });

    const labels = resolved(def).features.flatMap((feature) =>
      feature.channels.map((each) => each.label),
    );

    expect(labels).toEqual(['DI{unit}.1', 'DI{unit}.2', 'DI{unit}.3']);
  });

  it('[38 §5] `labels` give one per channel', () => {
    const def = definition({
      features: [{ kind: 'acme.a', count: 2, labels: ['AI2.1', 'AI2.2'], value: VALUE }],
    });

    const labels = resolved(def).features[0]?.channels.map((each) => each.label);

    expect(labels).toEqual(['AI2.1', 'AI2.2']);
  });

  it('[38 §5] a feature without `label` or `labels` gives channels without a label', () => {
    const [first] = resolved(definition()).features[0]?.channels ?? [];

    expect(first).toBeDefined();
    expect(first).not.toHaveProperty('label');
  });

  it('[38 §5] two calls give equal, new, deeply frozen objects', () => {
    const def = definition({ census: { di: 1 } });

    const first = resolved(def);
    const second = resolved(def);

    expect(second).toEqual(first);
    expect(second).not.toBe(first);
    expect(second.blocks[0]).not.toBe(first.blocks[0]);
    expect(second.features[0]).not.toBe(first.features[0]);
    expectDeepFrozen(first);
    expectDeepFrozen(second);
  });

  it('[38 §5] the input is neither changed nor frozen', () => {
    const def = definition();
    const before = structuredClone(def);

    resolved(def);

    expect(def).toEqual(before);
    expect(Object.isFrozen(def.blocks[0])).toBe(false);
    expect(Object.isFrozen(def.groups[0]?.label)).toBe(false);
  });
});
