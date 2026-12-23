import { describe, expect, it } from 'vitest';

import {
  checkValue,
  Values,
  type Annotations,
  type PrimitiveFormat,
  type Semantics,
  type Value,
  type ValueType,
} from './index.js';

type Factory = (s?: Semantics) => ValueType<unknown>;

/** Every primitive factory with a wire value and what it decodes to. */
const primitives: [PrimitiveFormat, Factory, Value, unknown][] = [
  ['bool', Values.bool, true, true],
  ['string', Values.string, 'a', 'a'],
  ['bytes', Values.bytes, 'AQL/', new Uint8Array([1, 2, 255])],
  ['int8', Values.int8, -128, -128],
  ['int16', Values.int16, -32_768, -32_768],
  ['int32', Values.int32, -2_147_483_648, -2_147_483_648],
  ['int64', Values.int64, '-5', -5n],
  ['uint8', Values.uint8, 255, 255],
  ['uint16', Values.uint16, 65_535, 65_535],
  ['uint32', Values.uint32, 4_294_967_295, 4_294_967_295],
  ['uint64', Values.uint64, '5', 5n],
  ['float32', Values.float32, 1.5, 1.5],
  ['float64', Values.float64, -0.1, -0.1],
  ['timestamp', Values.timestamp, 60, new Date(60_000)],
  ['tlv8', Values.tlv8, 'AQI=', new Uint8Array([1, 2])],
  ['json', Values.json, { a: [1, null, 'b'] }, { a: [1, null, 'b'] }],
  ['text', Values.text, { en: 'Label', cs: 'Popis' }, { en: 'Label', cs: 'Popis' }],
  [
    'schema',
    Values.schema,
    { type: 'primitive', format: 'bool' },
    { type: 'primitive', format: 'bool' },
  ],
];

const roundTrips = <T>(type: ValueType<T>, wire: Value, value: T): void => {
  expect(type.codec.decode(wire)).toEqual(value);
  expect(type.codec.encode(value)).toEqual(wire);
};

describe('Values: forms', () => {
  it('[06 §6] a member with `default` may be omitted and decodes to it', () => {
    const type = Values.struct({
      on: Values.bool({ default: false }),
      count: Values.int64({ default: '5' }),
    });

    expect(type.codec.validate({})).toBe(true);
    expect(type.codec.decode({})).toEqual({ on: false, count: 5n });
    expect(type.codec.decode({ on: true, count: '7' })).toEqual({ on: true, count: 7n });
  });

  it('[06 §6] an `optional` member decodes absent', () => {
    const type = Values.struct({ note: Values.optional(Values.string()) });

    expect(type.codec.validate({})).toBe(true);
    expect(type.codec.decode({})).not.toHaveProperty('note');
    expect(type.codec.encode({ note: undefined })).toStrictEqual({});
    roundTrips(type, { note: 'a' }, { note: 'a' });
  });

  it('[06 §6] omitting a plain member fails `validate`', () => {
    const type = Values.struct({ on: Values.bool() });

    expect(type.codec.validate({ on: false })).toBe(true);
    expect(type.codec.validate({})).toBe(false);
  });

  it.each<[string, () => unknown]>([
    [
      'optional() over a default',
      () => Values.struct({ a: Values.optional(Values.bool({ default: false })) }),
    ],
    [
      'both annotations',
      () => Values.struct({ a: Values.bool({ default: false, optional: true }) }),
    ],
  ])('[06 §6] `default` with `optional` is rejected at build: %s', (_name, build) => {
    expect(() => Values.struct({ a: Values.bool({ default: false }) })).not.toThrow();
    expect(() => Values.struct({ a: Values.optional(Values.bool()) })).not.toThrow();

    expect(build).toThrow();
  });

  it('[06 §6] `Values.void` schema is `{ type: "void" }` on the wire', () => {
    const { codec, schema } = Values.void;

    expect(JSON.parse(JSON.stringify(schema))).toStrictEqual({ type: 'void' });
    expect(codec.validate(codec.encode(undefined))).toBe(true);
  });
});

describe('Values: validate', () => {
  it('[06 §2] is advisory: limits and unknown fields pass', () => {
    const type = Values.struct({ port: Values.uint16({ max: 10 }) });

    expect(type.codec.validate({ port: 11, extra: true })).toBe(true);
  });
});

describe('Values: annotations', () => {
  it.each<[string, () => ValueType<unknown>]>([
    ...primitives
      .filter(([format]) => format !== 'string' && format !== 'bytes')
      .map(([format, make]): [string, () => ValueType<unknown>] => [
        format,
        () => make({ sensitive: true }),
      ]),
    ['struct', () => Values.struct({}, { sensitive: true })],
    ['array', () => Values.array(Values.string(), { sensitive: true })],
    ['record', () => Values.record(Values.string(), { sensitive: true })],
  ])(
    '[06 §6] `sensitive` on anything but string/bytes is rejected at build: %s',
    (_name, build) => {
      expect(() =>
        Values.struct({
          password: Values.string({ sensitive: true }),
          key: Values.bytes({ sensitive: true }),
        }),
      ).not.toThrow();

      expect(() => Values.struct({ a: build() })).toThrow();
    },
  );

  const text: Semantics = {
    label: { en: 'Label', cs: 'Popis' },
    hint: 'Hint',
    helpMd: { en: '**Help**' },
  };

  it('[06 §6] `label`, `hint`, `helpMd`, `enumLabels` reach the schema unchanged', () => {
    const choice: Semantics = {
      ...text,
      enumValues: ['a'],
      enumLabels: { a: { en: 'A', cs: 'Á' } },
    };

    expect(Values.string(choice).schema).toEqual({
      type: 'primitive',
      format: 'string',
      ...choice,
    });
    expect(Values.struct({}, text).schema).toMatchObject(text);
    expect(Values.array(Values.bool(), text).schema).toMatchObject(text);
    expect(Values.record(Values.bool(), text).schema).toMatchObject(text);
  });
});

describe('Values: primitives', () => {
  it.each(primitives)(
    '[06 §3] %s: schema is its format plus the given Semantics',
    (format, make) => {
      const semantics: Semantics = { label: 'L', unit: '%', min: 1, max: 2, step: 1, scaler: 0.1 };

      expect(make().schema).toEqual({ type: 'primitive', format });
      expect(make(semantics).schema).toEqual({ type: 'primitive', format, ...semantics });
    },
  );

  it.each(primitives)('[06 §3] %s round-trips', (_format, make, wire, value) => {
    roundTrips(make(), wire, value);
  });

  it.each<[string, () => ValueType<bigint>, string, bigint]>([
    ['int64 min', () => Values.int64(), '-9223372036854775808', -9_223_372_036_854_775_808n],
    ['int64 max', () => Values.int64(), '9223372036854775807', 9_223_372_036_854_775_807n],
    ['uint64 min', () => Values.uint64(), '0', 0n],
    ['uint64 max', () => Values.uint64(), '18446744073709551615', 18_446_744_073_709_551_615n],
  ])('[06 §2] %s: decimal string <-> bigint', (_name, make, wire, value) => {
    roundTrips(make(), wire, value);
  });

  it.each<[string, () => ValueType<Uint8Array>]>([
    ['bytes', () => Values.bytes()],
    ['tlv8', () => Values.tlv8()],
  ])('[06 §2] %s: padded base64 <-> Uint8Array', (_name, make) => {
    const type = make();

    roundTrips(type, '', new Uint8Array());
    roundTrips(type, 'AQ==', new Uint8Array([1]));
    roundTrips(type, 'AQI=', new Uint8Array([1, 2]));
    roundTrips(type, 'AQL/', new Uint8Array([1, 2, 255]));
    expect(type.codec.encode(new Uint8Array([9, 1, 2, 255]).subarray(1))).toBe('AQL/');
  });

  it('[06 §2] timestamp: epoch seconds <-> Date', () => {
    const type = Values.timestamp();

    roundTrips(type, 0, new Date(0));
    roundTrips(type, 4_294_967_295, new Date(4_294_967_295_000));
  });
});

describe('Values: combinators', () => {
  it('[06 §3] struct: schema, annotations, decode and encode of nested members', () => {
    const type = Values.struct(
      { inner: Values.struct({ big: Values.int64() }), on: Values.bool() },
      { label: 'S' },
    );

    expect(type.schema).toEqual({
      type: 'struct',
      label: 'S',
      fields: {
        inner: { type: 'struct', fields: { big: { type: 'primitive', format: 'int64' } } },
        on: { type: 'primitive', format: 'bool' },
      },
    });
    roundTrips(type, { inner: { big: '5' }, on: true }, { inner: { big: 5n }, on: true });
  });

  it('[06 §3] array: schema, decode and encode of items', () => {
    const type = Values.array(Values.int64(), { maxLength: 3 });

    expect(type.schema).toEqual({
      type: 'array',
      maxLength: 3,
      items: { type: 'primitive', format: 'int64' },
    });
    roundTrips(type, ['1', '2'], [1n, 2n]);
    roundTrips(type, [], []);
  });

  it('[06 §3] record: schema with `keys`, decode and encode of values', () => {
    const type = Values.record(Values.int64(), { maxLength: 3, keys: { pattern: '[a-z]+' } });

    expect(type.schema).toEqual({
      type: 'record',
      maxLength: 3,
      keys: { pattern: '[a-z]+' },
      values: { type: 'primitive', format: 'int64' },
    });
    roundTrips(type, { fast: '1', slow: '2' }, { fast: 1n, slow: 2n });
  });

  it('[06 §3] union: schema; decode and encode carry the tag', () => {
    const type = Values.union('mode', {
      count: Values.struct({ n: Values.int64() }),
      off: Values.struct({}),
    });

    expect(type.schema).toEqual({
      type: 'union',
      tag: 'mode',
      variants: {
        count: { type: 'struct', fields: { n: { type: 'primitive', format: 'int64' } } },
        off: { type: 'struct', fields: {} },
      },
    });
    roundTrips(type, { mode: 'count', n: '5' }, { mode: 'count', n: 5n });
    roundTrips(type, { mode: 'off' }, { mode: 'off' });
  });

  it('[06 §3] optional(): sets `optional`, other schema keys kept', () => {
    const plain = Values.string({ label: 'Note', maxLength: 3 });
    const type = Values.optional(plain);

    expect(type.schema).toEqual({
      type: 'primitive',
      format: 'string',
      label: 'Note',
      maxLength: 3,
      optional: true,
    });
    expect(plain.schema).not.toHaveProperty('optional');
  });
});

describe('Values: actor', () => {
  it('[06 §3] is an optional struct annotated `actor`, with the fields of 29 §5', () => {
    const string = { type: 'primitive', format: 'string' };
    const optional = { ...string, optional: true };
    const { schema } = Values.actor();

    expect(schema).toMatchObject({ type: 'struct', optional: true, actor: true });
    expect(schema).toHaveProperty('fields', {
      realm: string,
      id: optional,
      name: optional,
      level: { ...optional, enumValues: ['l1', 'l2'] },
      via: optional,
    });
  });

  it('[06 §3] round-trips as a struct member and may be absent', () => {
    const type = Values.struct({ by: Values.actor() });
    const by = {
      realm: 'idp',
      id: 'u-42',
      name: 'Tomas',
      level: 'l2',
      via: 'node:house',
    } as const;

    roundTrips(type, { by }, { by });
    roundTrips(type, { by: { realm: 'mqtt' } }, { by: { realm: 'mqtt' } });
    expect(type.codec.validate({})).toBe(true);
    expect(type.codec.decode({})).not.toHaveProperty('by');
    expect(type.codec.validate({ by: {} })).toBe(false);
  });

  it.each<[string, () => unknown]>([
    ['an array item', () => Values.array(Values.actor())],
    ['a record value', () => Values.record(Values.actor())],
    ['a union variant', () => Values.union('t', { a: Values.actor() })],
  ])('[06 §4] `actor` as %s is rejected at build', (_name, build) => {
    expect(() => Values.struct({ by: Values.actor() })).not.toThrow();

    expect(build).toThrow();
  });

  it.each<[string, () => ValueType<unknown>]>([
    ['bool', () => Values.bool({ actor: true })],
    ['string', () => Values.string({ actor: true })],
    ['struct', () => Values.struct({ realm: Values.string() }, { actor: true })],
    ['array', () => Values.array(Values.string(), { actor: true })],
    ['record', () => Values.record(Values.string(), { actor: true })],
  ])('[06 §4] `actor: true` set through %s is rejected at build', (_name, build) => {
    expect(() => Values.struct({ by: Values.actor() })).not.toThrow();

    expect(() => Values.struct({ by: build() })).toThrow();
  });
});

describe('Values: plugin', () => {
  const plugin = { kind: 'dali-controller' };
  const ref = () => Values.plugin('dali-controller');

  it('[04 §11] any kind builds: nestable, non-nestable, unknown', () => {
    for (const kind of ['dali-controller', 'device', 'acme.no-such-kind']) {
      expect(Values.plugin(kind).schema).toMatchObject({ plugin: { kind } });
    }
  });

  it('[04 §8] schema: struct `{ use: string, config: json = {} }`, annotated `plugin`', () => {
    expect(ref().schema).toStrictEqual({
      type: 'struct',
      plugin,
      fields: {
        use: { type: 'primitive', format: 'string' },
        config: { type: 'primitive', format: 'json', default: {} },
      },
    });
  });

  it('[04 §8] the given Annotations reach the schema next to `plugin`', () => {
    const annotations: Annotations = {
      label: { en: 'Controller', cs: 'Řadič' },
      hint: 'Hint',
      helpMd: { en: '**Help**' },
    };

    expect(Values.plugin('dali-controller', annotations).schema).toMatchObject({
      ...annotations,
      plugin,
    });
  });

  it('[04 §8] `config` may be omitted: it passes `validate` and decodes to `{}`', () => {
    const { codec } = ref();

    expect(codec.validate({ use: 'dali-x' })).toBe(true);
    expect(codec.decode({ use: 'dali-x' })).toStrictEqual({ use: 'dali-x', config: {} });
  });

  it('[04 §8] a given `config` decodes and encodes unchanged, with `use`', () => {
    const wire = { use: 'dali-x', config: { unit: 1, list: ['a', null], deep: { on: true } } };

    roundTrips(ref(), wire, wire);
  });

  it('[04 §8] checkValue checks the shape only', () => {
    const { schema } = ref();
    const check = (wire: Value) => checkValue(schema, wire, { limits: 'binding' });

    expect(check({ use: 'no-such-plugin', config: { no: ['such', 'field'] } })).toEqual([]);
    expect(check({ config: {} })).toMatchObject([{ path: ['use'], code: 'required' }]);
    expect(check({ use: 1 })).toMatchObject([{ path: ['use'], code: 'type' }]);
  });

  it.each<[string, Annotations]>([
    ['actor', { actor: true }],
    ['sensitive', { sensitive: true }],
    ['plugin', { plugin: { kind: 'device' } }],
  ])('[06 §4] `%s` passed as its Annotations is rejected at build', (_name, annotations) => {
    expect(() => Values.plugin('dali-controller', { label: 'L' })).not.toThrow();

    expect(() => Values.plugin('dali-controller', annotations)).toThrow();
  });

  it.each<[string, () => ValueType<unknown>]>([
    ['bool', () => Values.bool({ plugin })],
    ['string', () => Values.string({ plugin })],
    ['struct', () => Values.struct({ use: Values.string(), config: Values.json() }, { plugin })],
    ['array', () => Values.array(Values.string(), { plugin })],
    ['record', () => Values.record(Values.string(), { plugin })],
  ])('[06 §4] `plugin` set through %s is rejected at build', (_name, build) => {
    expect(() => Values.struct({ a: Values.string() })).not.toThrow();

    expect(() => Values.struct({ a: build() })).toThrow();
  });
});

describe('Values: void', () => {
  it.each<[string, () => unknown]>([
    ['a struct member', () => Values.struct({ a: Values.void })],
    ['an array item', () => Values.array(Values.void)],
  ])('[06 §4] `void` as %s is rejected at build', (_name, build) => {
    expect(() => Values.void).not.toThrow();
    expect(() => Values.struct({ a: Values.bool() })).not.toThrow();
    expect(() => Values.array(Values.bool())).not.toThrow();

    expect(build).toThrow();
  });

  it('[06 §4] `optional(Values.void)` is rejected at build', () => {
    expect(() => Values.optional(Values.bool())).not.toThrow();

    expect(() => Values.optional(Values.void)).toThrow();
  });
});

describe('Values: `sensitive` outside a struct member', () => {
  const secret = () => Values.string({ sensitive: true });

  it.each<[string, () => unknown]>([
    ['an array item', () => Values.array(secret())],
    ['a record value', () => Values.record(secret())],
    ['a union variant', () => Values.union('t', { a: secret() })],
  ])('[06 §4] `sensitive` as %s is rejected at build', (_name, build) => {
    expect(() => Values.struct({ a: secret() })).not.toThrow();

    expect(build).toThrow();
  });
});

/** `encode` as an untyped caller reaches it, so a wrong value needs no cast. */
const encoding =
  (type: ValueType<unknown>, value: unknown): (() => Value) =>
  () =>
    type.codec.encode(value);

describe('Values: rejected input', () => {
  it.each<[string, () => ValueType<unknown>, Value]>([
    ['bool', () => Values.bool(), 'true'],
    ['int64', () => Values.int64(), 5],
    ['bytes', () => Values.bytes(), 5],
    ['timestamp', () => Values.timestamp(), '60'],
    ['a struct without a plain member', () => Values.struct({ a: Values.bool() }), {}],
    ['array', () => Values.array(Values.bool()), {}],
    ['union', () => Values.union('t', { a: Values.struct({}) }), { t: 'b' }],
  ])('[06 §2] decode of a rejected value throws: %s', (_name, make, wire) => {
    const { codec } = make();

    expect(codec.validate(wire)).toBe(false);
    expect(() => codec.decode(wire)).toThrow();
  });

  it.each<[string, () => ValueType<unknown>, unknown]>([
    ['int64 from a number', () => Values.int64(), 5],
    ['uint64 from a string', () => Values.uint64(), '5'],
    ['bytes from a string', () => Values.bytes(), 'AQ=='],
    ['tlv8 from an array', () => Values.tlv8(), [1, 2]],
    ['timestamp from a number', () => Values.timestamp(), 60],
    ['struct from null', () => Values.struct({}), null],
    ['struct from an array', () => Values.struct({}), []],
    ['struct from a string', () => Values.struct({}), 'a'],
    ['array from an object', () => Values.array(Values.bool()), {}],
  ])('[06 §2] encode of a wrong type throws: %s', (_name, make, value) => {
    expect(encoding(make(), value)).toThrow();
  });

  it.each<[string, unknown]>([
    ['an unknown', { t: 'b' }],
    ['a non-string', { t: 1 }],
    ['a missing', {}],
  ])('[06 §2] encode of a union with %s tag throws', (_name, value) => {
    const type = Values.union('t', { a: Values.struct({}) });

    expect(encoding(type, { t: 'a' })).not.toThrow();
    expect(encoding(type, value)).toThrow();
  });

  it('[06 §2] struct encode: a class instance throws, `Object.create(null)` passes', () => {
    class Point {
      readonly x = 1;
    }
    const type = Values.struct({ x: Values.uint8() });
    const bare: unknown = Object.setPrototypeOf({ x: 1 }, null);

    expect(encoding(type, new Point())).toThrow();
    expect(encoding(type, bare)()).toEqual({ x: 1 });
  });
});

describe('Values: a union variant with the tag field', () => {
  it('[06 §2] a variant that declares the tag field itself keeps it, both ways', () => {
    const type = Values.union('mode', {
      count: Values.struct({ mode: Values.string(), n: Values.int64() }),
    });

    roundTrips(type, { mode: 'count', n: '5' }, { mode: 'count', n: 5n });
  });
});
