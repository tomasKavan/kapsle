import {
  channel,
  device,
  optional,
  polled,
  reading,
  Values,
  type Issue,
  type Value,
} from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { resolveDefinition } from './resolve-definition.js';
import type { UnresolvedDefinition } from './unresolved-definition.js';

type Types = Parameters<typeof resolveDefinition>[1];
type Fields = Parameters<typeof device>[1];
type Codec = Parameters<typeof reading>[0];
type Block = UnresolvedDefinition['blocks'][number];
type Feature = Readonly<Record<string, Value>>;
type Path = Issue['path'];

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

function resolve(
  types: Types,
  features: UnresolvedDefinition['features'],
  blocks: readonly Block[] = BLOCKS,
): ReturnType<typeof resolveDefinition> {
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
    features,
  };
  return resolveDefinition(def, types);
}

function issuesFor(
  types: Types,
  features: UnresolvedDefinition['features'],
  blocks: readonly Block[] = BLOCKS,
): readonly Issue[] {
  const result = resolve(types, features, blocks);
  if (result.ok) throw new Error('accepted');
  return result.issues;
}

/** The issues of one feature of a `DeviceType` with `fields`. */
function issuesOf(
  fields: Fields,
  feature: Feature,
  blocks: readonly Block[] = BLOCKS,
): readonly Issue[] {
  const types: Types = new Map([['acme.x', device('acme.x', fields)]]);
  return issuesFor(types, [{ kind: 'acme.x', count: 1, ...feature }], blocks);
}

/** Every issue is of `rule`, somewhere under `prefix`. */
function expectRule(issues: readonly Issue[], rule: string, prefix: Path): void {
  expect(issues.length).toBeGreaterThan(0);
  for (const issue of issues) {
    expect(issue).toMatchObject({ code: 'rule', rule });
    expect(issue.path.slice(0, prefix.length)).toEqual(prefix);
  }
}

/** One of the issues is of `code`, under `['features', 0]`, and names `key` last. */
function expectShape(issues: readonly Issue[], code: Issue['code'], key: string): void {
  const found = issues.map((issue) => ({
    code: issue.code,
    under: issue.path.slice(0, 2),
    key: issue.path.at(-1),
  }));
  expect(found).toContainEqual({ code, under: ['features', 0], key });
}

const hold = (addr: number, encoding = 'uint16') => ({ holdingReg: { addr, encoding } });
const bit = (addr: number, bitOffset = 0) => ({
  holdingReg: { addr, encoding: 'bool', bitOffset },
});

const WORD: Fields = { '@': reading(Values.uint16()) };

describe('hw.kind and hw.field', () => {
  it('[38 §6] a kind with no type in `types` is `hw.kind`', () => {
    const issues = issuesFor(new Map(), [{ kind: 'acme.x', count: 1, value: hold(0) }]);

    expect(issues).toEqual([
      expect.objectContaining({ code: 'rule', rule: 'hw.kind', path: ['features', 0, 'kind'] }),
    ]);
  });

  const pair = Values.struct({ a: Values.uint16(), b: Values.uint16() });

  it.each<[string, Fields, Feature, Path]>([
    ['a field', { x: reading(Values.uint16()) }, {}, ['x']],
    ['an `@` primitive', WORD, {}, ['value']],
    ['an `@` struct member', { '@': reading(pair) }, { a: hold(0) }, ['b']],
    ['a nested struct member', { x: reading(pair) }, { x: { a: hold(0) } }, ['x', 'b']],
    [
      'a member of a present `optional()` field',
      { x: optional(reading(pair)) },
      { x: { a: hold(0) } },
      ['x', 'b'],
    ],
  ])('[38 §6] %s that is missing is `hw.field`', (_what, fields, feature, keys) => {
    const issues = issuesOf(fields, feature);

    expectRule(issues, 'hw.field', ['features', 0, ...keys]);
  });

  it.each<[string, Fields, Feature, Path]>([
    ['in the feature', WORD, { value: hold(0), bogus: hold(1) }, ['bogus']],
    [
      'in a struct',
      { x: reading(pair) },
      { x: { a: hold(0), b: hold(1), bogus: hold(2) } },
      ['x', 'bogus'],
    ],
    [
      'for a `polled` member of `@`',
      { '@': polled({ a: Values.uint16() }) },
      { a: hold(0), polled: hold(1) },
      ['polled'],
    ],
    [
      'for a `polled` member of a field',
      { x: polled({ a: Values.uint16() }) },
      { x: { a: hold(0), polled: hold(1) } },
      ['x', 'polled'],
    ],
  ])('[38 §6] a key the type does not have, %s, is `hw.field`', (_where, fields, feature, keys) => {
    const issues = issuesOf(fields, feature);

    expectRule(issues, 'hw.field', ['features', 0, ...keys]);
  });

  const OPTIONS = [
    { code: 0, variant: 'one' },
    { code: 1, variant: 'two' },
  ];
  const tag = (options: Value = OPTIONS) => ({ ...hold(0), options });
  const union: Fields = {
    '@': reading(
      Values.union('mode', {
        one: Values.struct({ a: Values.uint16() }),
        two: Values.struct({ a: Values.uint16(), b: Values.uint16() }),
      }),
    ),
  };

  it('[38 §6] a union member missing for a variant is `hw.field`', () => {
    const issues = issuesOf(union, { mode: tag(), a: hold(1) });

    expectRule(issues, 'hw.field', ['features', 0]);
    expect(issues.map((issue) => issue.path.at(-1))).toContain('b');
  });

  it('[38 §6] an unknown `variant` is `hw.field`', () => {
    const options = [...OPTIONS, { code: 2, variant: 'three' }];

    const issues = issuesOf(union, { mode: tag(options), a: hold(1), two: { b: hold(2) } });

    expectRule(issues, 'hw.field', ['features', 0, 'mode']);
  });

  const variant = Values.struct({ a: Values.uint16() });
  const named = (name: string): Fields => ({
    '@': reading(Values.union('mode', { [name]: variant })),
  });

  it.each<[string, Fields, Feature]>([
    [
      'an `@` member and a field',
      {
        '@': reading(Values.struct({ a: Values.uint16(), x: Values.uint16() })),
        x: reading(Values.uint16()),
      },
      { a: hold(0), x: hold(1) },
    ],
    [
      'an `@` member and the feature key `count`',
      { '@': reading(Values.struct({ count: Values.uint16() })) },
      {},
    ],
    [
      'an `@` member and the feature key `label`',
      { '@': reading(Values.struct({ label: Values.uint16() })) },
      { label: 'X{n}' },
    ],
    ['a variant and a member', named('a'), { mode: tag([{ code: 0, variant: 'a' }]), a: hold(1) }],
  ])('[38 §6] one key meaning %s is `hw.field`', (_what, fields, feature) => {
    const issues = issuesOf(fields, feature);

    expectRule(issues, 'hw.field', ['features', 0]);
  });

  it.each<[string, Fields, Feature]>([
    ['field', { x: reading(Values.array(Values.uint16())) }, { x: hold(0) }],
    ['`@`', { '@': reading(Values.array(Values.uint16())) }, { value: hold(0) }],
    [
      'struct member',
      { x: reading(Values.struct({ list: Values.array(Values.uint16()) })) },
      { x: { list: hold(0) } },
    ],
  ])('[38 §6] an `array` schema as a %s is `hw.field`', (_where, fields, feature) => {
    const issues = issuesOf(fields, feature);

    expectRule(issues, 'hw.field', ['features', 0]);
  });
});

describe('hw.not-writable', () => {
  const flag: Fields = { '@': channel(Values.bool()) };

  it.each<[string, string, Feature]>([
    ['an `inputReg`', 'inputReg', { inputReg: { addr: 0, encoding: 'bool', bitOffset: 0 } }],
    [
      'an `inputReg` next to a `holdingReg`',
      'inputReg',
      { ...bit(0), inputReg: { addr: 0, encoding: 'bool', bitOffset: 0 } },
    ],
    ['a `discreteInput`', 'discreteInput', { discreteInput: { addr: 0 } }],
  ])('[38 §6] %s on a `channel` is `hw.not-writable`', (_what, space, value) => {
    const issues = issuesOf(flag, { value });

    expect(issues).toEqual([
      expect.objectContaining({
        code: 'rule',
        rule: 'hw.not-writable',
        path: ['features', 0, 'value', space],
      }),
    ]);
  });
});

describe('hw.encoding', () => {
  it.each<[string, Codec, Value]>([
    ['int16 for float32', Values.float32(), hold(0, 'int16')],
    ['uint32 for uint16', Values.uint16(), hold(0, 'uint32')],
    ['uint16 for int16', Values.int16(), hold(0, 'uint16')],
    ['a coil for uint16', Values.uint16(), { coil: { addr: 0 } }],
    ['a register bool for uint16', Values.uint16(), bit(0)],
    ['`scale` on a register `bool`', Values.bool(), { ...bit(0), scale: 2 }],
    ['`scale` on a coil', Values.bool(), { coil: { addr: 0 }, scale: 2 }],
    ['uint16 for bool', Values.bool(), hold(0)],
    ['uint16 with `scale` for bool', Values.bool(), { ...hold(0), scale: 2 }],
    ['uint16 with `scale` for string', Values.string(), { ...hold(0), scale: 2 }],
  ])('[38 §6] %s is `hw.encoding`', (_what, codec, value) => {
    const issues = issuesOf({ '@': reading(codec) }, { value });

    expectRule(issues, 'hw.encoding', ['features', 0, 'value']);
  });

  it.each<[string, Codec, string]>([
    ['int16', Values.float32(), 'int16'],
    ['uint32', Values.uint16(), 'uint32'],
    ['float32', Values.int16(), 'float32'],
    ['uint8', Values.uint32(), 'uint8'],
  ])(
    '[38 §3.5] with `scale`, the encoding %s feeds another number type',
    (_what, codec, encoding) => {
      const types: Types = new Map([['acme.x', device('acme.x', { '@': reading(codec) })]]);

      const result = resolve(types, [
        { kind: 'acme.x', count: 1, value: { ...hold(0, encoding), scale: 0.5 } },
      ]);

      expect(result.ok).toBe(true);
    },
  );
});

describe('hw.not-read', () => {
  const only = [block('holdingReg', 'hold', 0, 3)];

  it.each<[string, Value]>([
    ['a register outside every block', hold(10)],
    ['an address in a space without a block', { inputReg: { addr: 0, encoding: 'uint16' } }],
  ])('[38 §6] %s is `hw.not-read`', (_what, value) => {
    const issues = issuesOf(WORD, { value }, only);

    expectRule(issues, 'hw.not-read', ['features', 0, 'value']);
  });

  it('[38 §6] a later channel outside the block is `hw.not-read`', () => {
    const issues = issuesOf(WORD, { count: 4, value: hold(0) }, only);

    expectRule(issues, 'hw.not-read', ['features', 0, 'value']);
  });

  it('[38 §6] a 2-register value split over two blocks is `hw.not-read`', () => {
    const blocks = [...only, block('holdingReg', 'next', 3, 3)];

    const issues = issuesOf(
      { '@': reading(Values.uint32()) },
      { value: hold(2, 'uint32') },
      blocks,
    );

    expectRule(issues, 'hw.not-read', ['features', 0, 'value']);
  });

  it('[38 §6] every issue is reported at once: two faults give two issues', () => {
    const types: Types = new Map([['acme.x', device('acme.x', { '@': channel(Values.uint16()) })]]);

    const issues = issuesFor(types, [
      {
        kind: 'acme.x',
        count: 1,
        value: { ...hold(0), inputReg: { addr: 0, encoding: 'uint16' } },
      },
      { kind: 'acme.unknown', count: 1 },
    ]);

    expect(issues).toHaveLength(2);
    expect(issues).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          rule: 'hw.not-writable',
          path: ['features', 0, 'value', 'inputReg'],
        }),
        expect.objectContaining({ rule: 'hw.kind', path: ['features', 1, 'kind'] }),
      ]),
    );
  });
});

describe('shape of an address, a scale and an option', () => {
  it.each<[string, Value, string]>([
    ['a register without `addr`', { holdingReg: { encoding: 'uint16' } }, 'addr'],
    ['a register without `encoding`', { holdingReg: { addr: 0 } }, 'encoding'],
    ['a coil without `addr`', { coil: {} }, 'addr'],
  ])('[38 §3.4] %s is `required`', (_what, value, key) => {
    expectShape(issuesOf(WORD, { value }), 'required', key);
  });

  it.each<[string, Value, string]>([
    ['a register', { holdingReg: { addr: 0, encoding: 'uint16', extra: 1 } }, 'extra'],
    ['a coil', { coil: { addr: 0, encoding: 'bool' } }, 'encoding'],
  ])('[38 §3.4] an unknown key in the address of %s is `unknown-field`', (_what, value, key) => {
    expectShape(issuesOf({ '@': reading(Values.bool()) }, { value }), 'unknown-field', key);
  });

  it.each<[string, Value, string]>([
    ['a field that is not a mapping', 5, 'value'],
    ['an `addr` that is a string', { holdingReg: { addr: '0', encoding: 'uint16' } }, 'addr'],
    ['an `addr` that is not an integer', hold(1.5), 'addr'],
    ['an unknown `encoding`', hold(0, 'int99'), 'encoding'],
  ])('[38 §3.4] %s is `type`', (_what, value, key) => {
    expectShape(issuesOf(WORD, { value }), 'type', key);
  });

  const flag: Fields = { '@': reading(Values.bool()) };

  it.each<[string, Value]>([
    ['without `bitOffset`', { holdingReg: { addr: 0, encoding: 'bool' } }],
    ['with `bitOffset` -1', bit(0, -1)],
    ['with `bitOffset` 16', bit(0, 16)],
  ])('[38 §3.4] a `bool` register %s is rejected', (_what, value) => {
    const issues = issuesOf(flag, { value });

    expect(issues[0]?.path.slice(0, 3)).toEqual(['features', 0, 'value']);
  });

  it.each<[string, Fields, Value]>([
    ['`stride` 0 on a register', WORD, { holdingReg: { addr: 0, encoding: 'uint16', stride: 0 } }],
    ['`stride` 0 on a coil', flag, { coil: { addr: 0, stride: 0 } }],
    [
      '`bitStride` 0',
      flag,
      { holdingReg: { addr: 0, encoding: 'bool', bitOffset: 0, bitStride: 0 } },
    ],
  ])('[38 §3.4] %s is rejected', (_what, fields, value) => {
    const issues = issuesOf(fields, { count: 2, value });

    expect(issues[0]?.path.slice(0, 3)).toEqual(['features', 0, 'value']);
  });

  it.each([0, -1])('[38 §3.5] a `scale` of %i is rejected', (scale) => {
    const issues = issuesOf(WORD, { value: { ...hold(0), scale } });

    expect(issues[0]?.path.slice(0, 3)).toEqual(['features', 0, 'value']);
  });

  const moded: Fields = {
    '@': reading(Values.union('mode', { one: Values.struct({ a: Values.uint16() }) })),
  };
  const withOption = (option: Value): Feature => ({
    mode: { ...hold(0), options: [option] },
    a: hold(1),
  });

  it.each<[string, Value]>([
    ['code', { variant: 'one' }],
    ['variant', { code: 0 }],
  ])('[38 §4] an option without `%s` is `required`', (key, option) => {
    expectShape(issuesOf(moded, withOption(option)), 'required', key);
  });

  it('[38 §4] an unknown key in an option is `unknown-field`', () => {
    const issues = issuesOf(moded, withOption({ code: 0, variant: 'one', extra: 1 }));

    expectShape(issues, 'unknown-field', 'extra');
  });
});

/** One of the issues is `hw.field` at or under `prefix`. */
function expectFieldAt(issues: readonly Issue[], prefix: Path): void {
  const found = issues.map((issue) => ({
    code: issue.code,
    rule: 'rule' in issue ? issue.rule : undefined,
    under: issue.path.slice(0, prefix.length),
  }));
  expect(found).toContainEqual({ code: 'rule', rule: 'hw.field', under: prefix });
}

describe('`fixed`', () => {
  const union: Fields = {
    '@': reading(
      Values.union('mode', {
        one: Values.struct({ a: Values.uint16() }),
        two: Values.struct({ a: Values.uint16(), b: Values.uint16() }),
      }),
    ),
  };
  const mode = { fixed: 'one' };

  it('[38 §7] an unknown `fixed` variant is `hw.field`', () => {
    const issues = issuesOf(union, { mode: { fixed: 'three' }, a: hold(1) });

    expectFieldAt(issues, ['features', 0, 'mode']);
  });

  it.each<[string, Feature, Path]>([
    ['a member beside the tag', { b: hold(2) }, ['b']],
    ['its name', { two: { b: hold(2) } }, ['two']],
    ['a member under the fixed variant’s name', { one: { b: hold(2) } }, ['one', 'b']],
  ])('[38 §7] a key of another variant, %s, is `hw.field`', (_what, extra, keys) => {
    const issues = issuesOf(union, { mode, a: hold(1), ...extra });

    expectRule(issues, 'hw.field', ['features', 0, ...keys]);
  });

  it.each<[string, Value]>([
    ['holdingReg', { addr: 0, encoding: 'uint16' }],
    ['coil', { addr: 0 }],
    ['options', [{ code: 0, variant: 'one' }]],
  ])('[38 §7] `%s` beside `fixed` is `unknown-field`', (key, value) => {
    const issues = issuesOf(union, { mode: { ...mode, [key]: value }, a: hold(1) });

    expectShape(issues, 'unknown-field', key);
  });
});

describe('`zero` and `nonZero`', () => {
  const union: Fields = {
    '@': reading(
      Values.union('mode', {
        bool: Values.struct({ value: Values.bool() }),
        pwm: Values.struct({ value: Values.uint16() }),
        duty: Values.struct({ value: Values.uint16() }),
        two: Values.struct({ value: Values.uint16(), other: Values.uint16() }),
        text: Values.struct({ value: Values.string() }),
        nested: Values.struct({ value: Values.struct({ x: Values.uint16() }) }),
        float: Values.struct({ value: Values.float32() }),
      }),
    ),
  };
  const written: Feature = {
    bool: { value: bit(1) },
    pwm: { value: hold(16) },
    duty: { value: hold(17) },
    two: { value: hold(18), other: hold(19) },
    text: { value: hold(20) },
    nested: { value: { x: hold(21) } },
    float: { value: hold(22, 'float32') },
  };
  /** The feature with the keys of the two named variants. */
  const derived = (zero: string, nonZero: string): Feature => ({
    mode: { zero, nonZero },
    ...Object.fromEntries(
      Object.entries(written).filter(([name]) => name === zero || name === nonZero),
    ),
  });

  it.each<[string, string, string]>([
    ['zero', 'none', 'pwm'],
    ['nonZero', 'bool', 'none'],
  ])('[38 §7] an unknown `%s` variant is `hw.field`', (_key, zero, nonZero) => {
    const issues = issuesOf(union, derived(zero, nonZero));

    expectFieldAt(issues, ['features', 0, 'mode']);
  });

  it('[38 §7] the same variant twice is `hw.field`', () => {
    const issues = issuesOf(union, derived('pwm', 'pwm'));

    expectRule(issues, 'hw.field', ['features', 0]);
  });

  it.each<[string, string, string]>([
    ['zero', 'two', 'pwm'],
    ['nonZero', 'bool', 'two'],
  ])('[38 §7] a `%s` variant with two members is `hw.field`', (_key, zero, nonZero) => {
    const issues = issuesOf(union, derived(zero, nonZero));

    expectFieldAt(issues, ['features', 0]);
  });

  it.each<[string, string]>([
    ['string', 'text'],
    ['struct', 'nested'],
  ])('[38 §4] a member that is a %s is `hw.field`', (_what, zero) => {
    const issues = issuesOf(union, derived(zero, 'pwm'));

    expectFieldAt(issues, ['features', 0]);
  });

  it.each<[string, Feature]>([
    ['one `value` beside the tag', { value: hold(5) }],
    ['the same address under both names', { pwm: { value: hold(5) }, duty: { value: hold(5) } }],
  ])('[38 §7] one address for both variants, %s, is `hw.field`', (_what, keys) => {
    const issues = issuesOf(union, { mode: { zero: 'pwm', nonZero: 'duty' }, ...keys });

    expectRule(issues, 'hw.field', ['features', 0]);
  });

  it.each(['bool', 'float'])('[38 §7] a `nonZero` member of `%s` is `hw.field`', (nonZero) => {
    const issues = issuesOf(union, derived('pwm', nonZero));

    expectFieldAt(issues, ['features', 0]);
  });

  it.each<[string, Feature, string]>([
    ['a member beside the tag', { other: hold(30) }, 'other'],
    ['its name', { duty: { value: hold(30) } }, 'duty'],
  ])('[38 §7] a key of a third variant, %s, is `hw.field`', (_what, extra, key) => {
    const issues = issuesOf(union, { ...derived('bool', 'pwm'), ...extra });

    expectRule(issues, 'hw.field', ['features', 0, key]);
  });

  it('[38 §7] `scale` on the `nonZero` member is `hw.encoding`', () => {
    const issues = issuesOf(union, {
      ...derived('bool', 'pwm'),
      pwm: { value: { ...hold(16), scale: 0.1 } },
    });

    expectRule(issues, 'hw.encoding', ['features', 0, 'pwm', 'value']);
  });

  it.each(['bool', 'pwm'])('[38 §4] the member of `%s` left out is `hw.field`', (variant) => {
    const issues = issuesOf(union, { ...derived('bool', 'pwm'), [variant]: {} });

    expectFieldAt(issues, ['features', 0]);
  });

  it.each<[string, Feature]>([
    ['bool', { bool: { value: bit(200) } }],
    ['pwm', { pwm: { value: hold(200) } }],
  ])('[38 §6] the member of `%s` outside every block is `hw.not-read`', (variant, moved) => {
    const issues = issuesOf(union, { ...derived('bool', 'pwm'), ...moved });

    expectRule(issues, 'hw.not-read', ['features', 0, variant, 'value']);
  });

  it.each<[string, Value]>([
    ['holdingReg', { addr: 0, encoding: 'uint16' }],
    ['coil', { addr: 0 }],
    ['options', [{ code: 0, variant: 'bool' }]],
  ])('[38 §7] `%s` beside `zero` and `nonZero` is `unknown-field`', (key, value) => {
    const issues = issuesOf(union, {
      ...derived('bool', 'pwm'),
      mode: { zero: 'bool', nonZero: 'pwm', [key]: value },
    });

    expectShape(issues, 'unknown-field', key);
  });
});
