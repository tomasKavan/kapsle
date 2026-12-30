import {
  channel,
  device,
  method,
  optional,
  polled,
  reading,
  Values,
  type Value,
} from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { resolveDefinition } from './resolve-definition.js';
import type { ResolvedChannel } from './resolved-channel.js';
import type { UnresolvedDefinition } from './unresolved-definition.js';

type Types = Parameters<typeof resolveDefinition>[1];
type Fields = Parameters<typeof device>[1];
type Block = UnresolvedDefinition['blocks'][number];
type Feature = Readonly<Record<string, Value>>;

const block = (type: Block['type'], id: string, start = 0, count = 100): Block => ({
  id,
  type,
  start,
  count,
  rate: 'fast',
});

const BLOCKS: readonly Block[] = [
  block('holdingReg', 'hold'),
  block('inputReg', 'input'),
  block('coil', 'coils'),
  block('discreteInput', 'discrete'),
];

/** The channels of every feature of one `DeviceType`, resolved. */
function resolveAll(
  fields: Fields,
  features: readonly Feature[],
  blocks: readonly Block[] = BLOCKS,
): readonly ResolvedChannel[] {
  const types: Types = new Map([['acme.x', device('acme.x', fields)]]);
  const def: UnresolvedDefinition = {
    id: 'custom/modbus/acme/wm',
    transport: 'modbus',
    vendor: 'acme',
    device: 'wm',
    name: 'Water meter',
    handshake: 'none',
    identifies: {},
    blocks,
    groups: [],
    features: features.map((feature) => ({ kind: 'acme.x', count: 1, ...feature })),
  };
  const result = resolveDefinition(def, types);
  if (!result.ok) throw new Error(`rejected: ${JSON.stringify(result.issues)}`);
  return result.value.features.flatMap((feature) => feature.channels);
}

/** The fields of the only channel. */
function resolveOne(
  fields: Fields,
  feature: Feature,
  blocks: readonly Block[] = BLOCKS,
): ResolvedChannel['fields'] {
  const [first] = resolveAll(fields, [feature], blocks);
  if (first === undefined) throw new Error('no channel');
  return first.fields;
}

const hold = (addr: number) => ({ holdingReg: { addr, encoding: 'uint16' } });

/** A resolved `uint16` holding register in the block `hold`. */
const word = (addr: number) => ({
  space: 'holdingReg',
  addr,
  encoding: 'uint16',
  scale: 1,
  integer: true,
  blockId: 'hold',
});

const readWord = (addr: number) => ({ type: 'value', read: word(addr) });

describe('fields', () => {
  it('[38 §4] the members of an `@` struct are written directly in the feature', () => {
    const fields = resolveOne(
      { '@': reading(Values.struct({ a: Values.uint16(), b: Values.uint16() })) },
      { a: hold(1), b: hold(2) },
    );

    expect(fields).toEqual({
      '@': { type: 'struct', members: { a: readWord(1), b: readWord(2) } },
    });
  });

  it('[38 §4] a `reading` has no write address', () => {
    const fields = resolveOne(
      { '@': reading(Values.bool()) },
      { value: { holdingReg: { addr: 1, encoding: 'bool', bitOffset: 0 }, coil: { addr: 2 } } },
    );

    expect(fields['@']).not.toHaveProperty('write');
  });

  it('[38 §4] an `@` primitive is written as `value`', () => {
    const fields = resolveOne({ '@': reading(Values.uint16()) }, { value: hold(3) });

    expect(fields).toEqual({ '@': readWord(3) });
  });

  it('[38 §4] any other field is written under its own name', () => {
    const fields = resolveOne(
      { '@': reading(Values.struct({ a: Values.uint16() })), x: reading(Values.uint16()) },
      { a: hold(1), x: hold(2) },
    );

    expect(Object.keys(fields).sort()).toEqual(['@', 'x']);
    expect(fields['x']).toEqual(readWord(2));
  });

  it('[38 §4] a struct member is a nested key', () => {
    const inner = Values.struct({ low: Values.uint16() });
    const fields = resolveOne(
      { x: reading(Values.struct({ a: Values.uint16(), inner })) },
      { x: { a: hold(1), inner: { low: hold(2) } } },
    );

    expect(fields['x']).toEqual({
      type: 'struct',
      members: { a: readWord(1), inner: { type: 'struct', members: { low: readWord(2) } } },
    });
  });

  it.each<[string, Feature, object]>([
    ['coil', { coil: { addr: 200 } }, { space: 'coil', addr: 200, encoding: 'bool' }],
    [
      'holdingReg',
      { holdingReg: { addr: 200, encoding: 'uint16' } },
      { space: 'holdingReg', addr: 200, encoding: 'uint16' },
    ],
  ])('[38 §4] a `method` field with one `%s` is only written', (_space, address, expected) => {
    const fields = resolveOne({ reset: method('mutates', Values.void) }, { reset: address });

    expect(fields['reset']).toMatchObject({ type: 'method', write: expected });
    expect(fields['reset']).not.toHaveProperty('read');
    expect(fields['reset']).not.toHaveProperty('write.blockId');
  });

  it('[38 §4] a `polled` member is not written and not in the result', () => {
    const fields = resolveOne(
      {
        '@': polled({ a: Values.uint16() }),
        x: polled({ b: Values.uint16() }),
      },
      { a: hold(1), x: { b: hold(2) } },
    );

    expect(fields).toEqual({
      '@': { type: 'struct', members: { a: readWord(1) } },
      x: { type: 'struct', members: { b: readWord(2) } },
    });
  });

  const withOptional: Fields = {
    '@': reading(Values.struct({ a: Values.uint16() })),
    x: optional(reading(Values.uint16())),
  };

  it('[38 §4] an `optional()` field that is left out is absent', () => {
    const fields = resolveOne(withOptional, { a: hold(1) });

    expect(Object.keys(fields)).toEqual(['@']);
  });

  it('[38 §4] an `optional()` field that is present is resolved', () => {
    const fields = resolveOne(withOptional, { a: hold(1), x: hold(2) });

    expect(fields['x']).toEqual(readWord(2));
  });
});

describe('union', () => {
  const MODE = Values.union('mode', {
    bool: Values.struct({ value: Values.bool() }),
    pwm: Values.struct({ value: Values.uint16() }),
  });
  const OPTIONS = [
    { code: 0, variant: 'bool' },
    { code: 1, variant: 'pwm' },
  ];
  const tag = (options: Value) => ({ holdingReg: { addr: 2, encoding: 'uint16' }, options });
  const bit = {
    coil: { addr: 0 },
    holdingReg: { addr: 1, encoding: 'bool', bitOffset: 0 },
  };
  const feature: Feature = { mode: tag(OPTIONS), value: bit, pwm: { value: hold(30) } };

  it('[38 §4] the key is the union’s tag, and each option names its variant', () => {
    const fields = resolveOne({ '@': channel(MODE) }, feature);

    expect(fields['@']).toMatchObject({
      type: 'union',
      tag: {
        type: 'value',
        read: { space: 'holdingReg', addr: 2, encoding: 'uint16', blockId: 'hold' },
        write: { space: 'holdingReg', addr: 2 },
      },
    });
    expect(fields['@']).toHaveProperty('options', OPTIONS);
  });

  it('[38 §4] a union in a field other than `@` is nested under that field', () => {
    const fields = resolveOne({ x: channel(MODE) }, { x: feature });

    expect(fields['x']).toMatchObject({ type: 'union', options: OPTIONS });
  });

  it('[38 §4] members written beside the tag serve every variant', () => {
    const same = Values.union('mode', {
      one: Values.struct({ value: Values.uint16() }),
      two: Values.struct({ value: Values.uint16() }),
    });
    const fields = resolveOne(
      { '@': reading(same) },
      {
        mode: tag([
          { code: 0, variant: 'one' },
          { code: 1, variant: 'two' },
        ]),
        value: hold(5),
      },
    );

    expect(fields['@']).toHaveProperty('variants', {
      one: { value: readWord(5) },
      two: { value: readWord(5) },
    });
  });

  it('[38 §4] a key with the variant’s name overrides the shared members', () => {
    const fields = resolveOne({ '@': channel(MODE) }, feature);

    expect(fields['@']).toMatchObject({
      variants: {
        bool: {
          value: {
            type: 'value',
            read: { space: 'holdingReg', addr: 1, encoding: 'bool', bitOffset: 0 },
            write: { space: 'coil', addr: 0 },
          },
        },
        pwm: {
          value: {
            type: 'value',
            read: { space: 'holdingReg', addr: 30, encoding: 'uint16' },
            write: { space: 'holdingReg', addr: 30 },
          },
        },
      },
    });
  });

  it('[38 §4] `unit`, `range` and `conversionTime` are kept in the options', () => {
    const options = [
      { code: 0, variant: 'bool', unit: 'V', range: [0, 10], conversionTime: '750ms' },
      { code: 1, variant: 'pwm' },
    ];
    const fields = resolveOne({ '@': channel(MODE) }, { ...feature, mode: tag(options) });

    expect(fields['@']).toHaveProperty('options', options);
  });

  it('[38 §4] options are filtered by `channels`, counted from 1 within the feature', () => {
    const limited = (channels: Value) =>
      tag([
        { code: 0, variant: 'bool' },
        { code: 1, variant: 'pwm', channels },
      ]);

    const channels = resolveAll({ '@': channel(MODE) }, [
      { ...feature, count: 3, mode: limited([1, 3]) },
      { ...feature, count: 2, mode: limited([2]) },
    ]);

    const codes = channels.map((each) => {
      const node = each.fields['@'];
      return node?.type === 'union' ? node.options.map((option) => option.code) : undefined;
    });
    expect(codes).toEqual([[0, 1], [0], [0, 1], [0], [0, 1]]);
  });
});

describe('addresses in the result', () => {
  const addresses = (
    codec: Parameters<typeof reading>[0],
    address: Feature,
    count: number,
  ): readonly unknown[] =>
    resolveAll({ '@': reading(codec) }, [{ count, value: address }]).map((each) => {
      const node = each.fields['@'];
      if (node?.type !== 'value') throw new Error('not a value');
      const { addr, bitOffset } = node.read;
      return bitOffset === undefined ? addr : [addr, bitOffset];
    });

  it.each<[string, Parameters<typeof reading>[0], Feature, readonly unknown[]]>([
    ['a 1-register value', Values.uint16(), hold(10), [10, 11, 12]],
    [
      'a 2-register value',
      Values.uint32(),
      { holdingReg: { addr: 10, encoding: 'uint32' } },
      [10, 12, 14],
    ],
    [
      'a written `stride`',
      Values.uint16(),
      { holdingReg: { addr: 10, encoding: 'uint16', stride: 5 } },
      [10, 15, 20],
    ],
    ['a coil', Values.bool(), { coil: { addr: 7 } }, [7, 8, 9]],
    ['a coil with `stride`', Values.bool(), { coil: { addr: 7, stride: 4 } }, [7, 11, 15]],
    ['a discrete input', Values.bool(), { discreteInput: { addr: 7 } }, [7, 8, 9]],
  ])('[38 §3.4] each channel of %s has its own address', (_what, codec, address, expected) => {
    expect(addresses(codec, address, 3)).toEqual(expected);
  });

  it.each<[string, object, readonly unknown[]]>([
    [
      'the default `bitStride`',
      { bitOffset: 14 },
      [
        [4, 14],
        [4, 15],
        [5, 0],
        [5, 1],
      ],
    ],
    [
      'a written `bitStride`',
      { bitOffset: 1, bitStride: 8 },
      [
        [4, 1],
        [4, 9],
        [5, 1],
        [5, 9],
      ],
    ],
  ])('[38 §3.4] a bit past 15 goes on in the next register, with %s', (_what, bits, expected) => {
    const address = { holdingReg: { addr: 4, encoding: 'bool', ...bits } };

    expect(addresses(Values.bool(), address, 4)).toEqual(expected);
  });

  it('[38 §3.5] `scale` is 1 when not written', () => {
    const fields = resolveOne({ '@': channel(Values.uint16()) }, { value: hold(1) });

    expect(fields['@']).toMatchObject({ read: { scale: 1 }, write: { scale: 1 } });
  });

  it('[38 §3.5] a written `scale` is on the read and the write address', () => {
    const fields = resolveOne(
      { '@': channel(Values.float32()) },
      { value: { holdingReg: { addr: 1, encoding: 'int16' }, scale: 0.01 } },
    );

    expect(fields['@']).toMatchObject({ read: { scale: 0.01 }, write: { scale: 0.01 } });
  });

  it.each<[string, Parameters<typeof reading>[0], boolean]>([
    ['uint8', Values.uint8(), true],
    ['uint16', Values.uint16(), true],
    ['int16', Values.int16(), true],
    ['uint32', Values.uint32(), true],
    ['float32', Values.float32(), false],
  ])('[38 §3.5] `integer` follows the schema type %s', (encoding, codec, integer) => {
    const fields = resolveOne(
      { '@': reading(codec) },
      { value: { holdingReg: { addr: 1, encoding } } },
    );

    expect(fields['@']).toMatchObject({ read: { encoding, integer } });
  });

  it('[38 §3.5] `integer` comes from the schema type, not from the encoding', () => {
    const fields = resolveOne(
      { '@': reading(Values.float32()) },
      { value: { ...hold(1), scale: 0.1 } },
    );

    expect(fields['@']).toMatchObject({ read: { encoding: 'uint16', integer: false } });
  });

  it.each([
    ['coil', 'coils'],
    ['discreteInput', 'discrete'],
  ])('[38 §5] a `%s` has encoding `bool`', (space, blockId) => {
    const fields = resolveOne({ '@': reading(Values.bool()) }, { value: { [space]: { addr: 3 } } });

    expect(fields['@']).toEqual({
      type: 'value',
      read: { space, addr: 3, encoding: 'bool', scale: 1, integer: false, blockId },
    });
  });

  it('[38 §5] `blockId` is the block each channel is read from', () => {
    const channels = resolveAll(
      { '@': reading(Values.uint16()) },
      [{ count: 4, value: hold(0) }],
      [block('holdingReg', 'low', 0, 2), block('holdingReg', 'high', 2, 2)],
    );

    const ids = channels.map((each) => {
      const node = each.fields['@'];
      return node?.type === 'value' ? node.read.blockId : undefined;
    });
    expect(ids).toEqual(['low', 'low', 'high', 'high']);
  });
});

describe('read and write addresses', () => {
  const bool: Fields = { '@': reading(Values.bool()) };
  const flag: Fields = { '@': channel(Values.bool()) };
  const register = (addr: number) => ({ addr, encoding: 'bool', bitOffset: 0 });

  it.each<[string, Feature]>([
    [
      'holdingReg',
      {
        discreteInput: { addr: 1 },
        coil: { addr: 1 },
        inputReg: register(1),
        holdingReg: register(1),
      },
    ],
    ['inputReg', { discreteInput: { addr: 1 }, coil: { addr: 1 }, inputReg: register(1) }],
    ['coil', { discreteInput: { addr: 1 }, coil: { addr: 1 } }],
    ['discreteInput', { discreteInput: { addr: 1 } }],
  ])('[38 §4] `%s` is read when nothing before it is present', (space, value) => {
    const fields = resolveOne(bool, { value });

    expect(fields['@']).toMatchObject({ read: { space } });
  });

  it.each<[string, Feature]>([
    ['inputReg', { holdingReg: register(200), inputReg: register(1) }],
    ['coil', { holdingReg: register(200), inputReg: register(200), coil: { addr: 1 } }],
    [
      'discreteInput',
      { holdingReg: register(200), coil: { addr: 200 }, discreteInput: { addr: 1 } },
    ],
  ])('[38 §4] an address outside every block is skipped, down to `%s`', (space, value) => {
    const fields = resolveOne(bool, { value });

    expect(fields['@']).toMatchObject({ read: { space, addr: 1 } });
  });

  it('[38 §4] a block of another type does not count', () => {
    const fields = resolveOne(bool, { value: { holdingReg: register(1), coil: { addr: 1 } } }, [
      block('coil', 'coils'),
      block('inputReg', 'input'),
    ]);

    expect(fields['@']).toMatchObject({ read: { space: 'coil', blockId: 'coils' } });
  });

  it('[38 §4] a `coil` is written when present', () => {
    const fields = resolveOne(flag, { value: { coil: { addr: 5 } } });

    expect(fields['@']).toMatchObject({
      read: { space: 'coil', addr: 5 },
      write: { space: 'coil', addr: 5 },
    });
  });

  it('[38 §4] a `holdingReg` is written when there is no `coil`', () => {
    const fields = resolveOne(flag, { value: { holdingReg: register(5) } });

    expect(fields['@']).toMatchObject({
      read: { space: 'holdingReg', addr: 5 },
      write: { space: 'holdingReg', addr: 5, encoding: 'bool', bitOffset: 0 },
    });
  });

  it('[38 §7] the register is read and the coil written when both exist', () => {
    const fields = resolveOne(flag, { value: { holdingReg: register(5), coil: { addr: 9 } } });

    expect(fields['@']).toMatchObject({
      read: { space: 'holdingReg', addr: 5, blockId: 'hold' },
      write: { space: 'coil', addr: 9, encoding: 'bool' },
    });
  });

  it('[38 §5] a write address outside every block has no `blockId`', () => {
    const fields = resolveOne(flag, { value: { holdingReg: register(5), coil: { addr: 200 } } });

    expect(fields['@']).toMatchObject({ write: { space: 'coil', addr: 200 } });
    expect(fields['@']).not.toHaveProperty('write.blockId');
  });
});

describe('a union without a tag register', () => {
  const AO = Values.union('mode', {
    voltage10: Values.struct({ value: Values.float32() }),
    current20: Values.struct({ value: Values.float32(), loop: Values.bool() }),
  });
  const scaled = (addr: number) => ({
    holdingReg: { addr, encoding: 'uint16' },
    scale: 0.0025,
  });
  const address = (addr: number): unknown => expect.objectContaining({ addr, scale: 0.0025 });
  const fixedAt = (addr: number) => ({
    type: 'fixed',
    variant: 'voltage10',
    members: { value: { type: 'value', read: address(addr), write: address(addr) } },
  });
  const mode = { fixed: 'voltage10' };

  it.each<[string, Feature]>([
    ['beside the tag', { mode, value: scaled(2) }],
    ['under the variant’s name', { mode, voltage10: { value: scaled(2) } }],
    [
      'under the variant’s name, which overrides',
      { mode, value: scaled(30), voltage10: { value: scaled(2) } },
    ],
  ])(
    '[38 §7] `fixed` resolves with only its own members, written %s, for every channel',
    (_where, feature) => {
      const channels = resolveAll({ '@': channel(AO) }, [{ ...feature, count: 4 }]);

      expect(channels.map((each) => each.fields['@'])).toEqual([2, 3, 4, 5].map(fixedAt));
    },
  );

  it('[38 §7] `fixed` resolves in `@` and in another field', () => {
    const fields = resolveOne(
      { '@': channel(AO), x: channel(AO) },
      { mode, value: scaled(2), x: { mode, value: scaled(3) } },
    );

    expect(fields).toEqual({ '@': fixedAt(2), x: fixedAt(3) });
  });
});

describe('a union whose tag follows a value', () => {
  const variants = {
    bool: Values.struct({ value: Values.bool() }),
    pwm: Values.struct({ value: Values.uint16() }),
  };
  const feature: Feature = {
    mode: { zero: 'bool', nonZero: 'pwm' },
    value: { coil: { addr: 0 }, holdingReg: { addr: 1, encoding: 'bool', bitOffset: 0 } },
    pwm: { value: hold(16) },
  };
  const address = (expected: object): unknown => expect.objectContaining(expected);
  const nodeAt = (i: number) => ({
    type: 'derived',
    zero: 'bool',
    nonZero: 'pwm',
    variants: {
      bool: {
        value: {
          type: 'value',
          read: address({ space: 'holdingReg', addr: 1, encoding: 'bool', bitOffset: i }),
          write: address({ space: 'coil', addr: i }),
        },
      },
      pwm: {
        value: {
          type: 'value',
          read: address({ space: 'holdingReg', addr: 16 + i, encoding: 'uint16' }),
          write: address({ space: 'holdingReg', addr: 16 + i }),
        },
      },
    },
  });

  it('[38 §7] `zero` and `nonZero` resolve with the one member of each, for every channel', () => {
    const channels = resolveAll({ '@': channel(Values.union('mode', variants)) }, [
      { ...feature, count: 4 },
    ]);

    expect(channels.map((each) => each.fields['@'])).toEqual([0, 1, 2, 3].map(nodeAt));
  });

  it('[38 §4] of three variants only the two named are there, and the third needs no keys', () => {
    const three = Values.union('mode', {
      ...variants,
      servo: Values.struct({ angle: Values.uint16(), speed: Values.uint16() }),
    });

    const fields = resolveOne({ '@': channel(three) }, feature);

    expect(fields['@']).toEqual(nodeAt(0));
  });
});
