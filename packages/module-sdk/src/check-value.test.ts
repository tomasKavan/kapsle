import { describe, expect, it } from 'vitest';

import {
  checkValue,
  type Issue,
  type IssueCode,
  type LocalizedText,
  type PrimitiveFormat,
  type PrimitiveSchema,
  type Semantics,
  type StructSchema,
  type Value,
  type ValueSchema,
} from './index.js';

type Limits = 'advisory' | 'binding';
type Found = Pick<Issue, 'path' | 'code'>;

const prim = (format: PrimitiveFormat, s: Semantics = {}): PrimitiveSchema => ({
  type: 'primitive',
  format,
  ...s,
});

const struct = (fields: Record<string, ValueSchema>): StructSchema => ({ type: 'struct', fields });

/** The order of issues is not part of the contract. */
const sorted = (issues: readonly Found[]): Found[] =>
  issues
    .map(({ path, code }) => ({ path, code }))
    .sort((a, b) => JSON.stringify(a).localeCompare(JSON.stringify(b)));

const found = (schema: ValueSchema, wire: Value, limits: Limits = 'binding'): Found[] =>
  sorted(checkValue(schema, wire, { limits }));

const at = (code: IssueCode, ...path: (string | number)[]): Found => ({ path, code });

const english = (text: LocalizedText): string | undefined =>
  typeof text === 'string' ? text : text['en'];

const rates: ValueSchema = {
  type: 'record',
  values: prim('uint16'),
  keys: { pattern: '[a-z]+', maxLength: 6 },
  maxLength: 2,
};

const output: ValueSchema = {
  type: 'union',
  tag: 'mode',
  variants: {
    voltage10: struct({ volts: prim('float32', { max: 10 }) }),
    off: struct({}),
  },
};

interface Fixture {
  readonly name: string;
  readonly schema: ValueSchema;
  readonly wire: Value;
  readonly issues: readonly Found[];
}

/** Fixtures whose issues need binding limits (06 §5.1). */
const limitFixtures: Record<string, readonly Fixture[]> = {
  'unknown-field': [
    {
      name: 'at the root',
      schema: struct({ scan: prim('uint16', { optional: true }) }),
      wire: { scna: 1 },
      issues: [at('unknown-field', 'scna')],
    },
    {
      name: 'nested, under a name every JS object inherits',
      schema: struct({ transport: struct({}) }),
      wire: { transport: { constructor: 1 } },
      issues: [at('unknown-field', 'transport', 'constructor')],
    },
    {
      name: 'in a union variant',
      schema: output,
      wire: { mode: 'off', volts: 1 },
      issues: [at('unknown-field', 'volts')],
    },
  ],
  min: [
    {
      name: 'a number below min',
      schema: struct({ unit: prim('uint8', { min: 1 }) }),
      wire: { unit: 0 },
      issues: [at('min', 'unit')],
    },
    {
      name: 'an int64 string below min',
      schema: prim('int64', { min: 10 }),
      wire: '9',
      issues: [at('min')],
    },
  ],
  max: [
    {
      name: 'a number above max',
      schema: { type: 'array', items: prim('float64', { max: 1.5 }) },
      wire: [1.5, 1.6],
      issues: [at('max', 1)],
    },
    {
      name: 'a uint64 string above max',
      schema: prim('uint64', { max: 10 }),
      wire: '11',
      issues: [at('max')],
    },
    {
      name: 'in a union variant',
      schema: output,
      wire: { mode: 'voltage10', volts: 11 },
      issues: [at('max', 'volts')],
    },
  ],
  'max-length': [
    {
      name: 'a string',
      schema: struct({ label: prim('string', { maxLength: 3 }) }),
      wire: { label: 'abcd' },
      issues: [at('max-length', 'label')],
    },
    {
      name: 'an array',
      schema: { type: 'array', items: prim('bool'), maxLength: 1 },
      wire: [true, false],
      issues: [at('max-length')],
    },
  ],
  pattern: [
    {
      name: 'a match that starts too late',
      schema: prim('string', { pattern: 'ab+' }),
      wire: 'xabb',
      issues: [at('pattern')],
    },
    {
      name: 'a match that ends too early',
      schema: prim('string', { pattern: 'ab+' }),
      wire: 'abbx',
      issues: [at('pattern')],
    },
    {
      name: 'alternatives are matched against the whole string too',
      schema: prim('string', { pattern: 'a|b' }),
      wire: 'ab',
      issues: [at('pattern')],
    },
  ],
  enum: [
    {
      name: 'a string',
      schema: struct({ parity: prim('string', { enumValues: ['none', 'even'] }) }),
      wire: { parity: 'odd' },
      issues: [at('enum', 'parity')],
    },
    {
      name: 'a number',
      schema: prim('uint32', { enumValues: [9600, 19200] }),
      wire: 4800,
      issues: [at('enum')],
    },
  ],
};

/** Fixtures whose issues are shape: reported in both modes. */
const shapeFixtures: Record<string, readonly Fixture[]> = {
  required: [
    {
      name: 'a missing member',
      schema: struct({ host: prim('string'), port: prim('uint16') }),
      wire: { host: 'a' },
      issues: [at('required', 'port')],
    },
    {
      name: 'a missing member of an array item',
      schema: { type: 'array', items: struct({ unit: prim('uint8') }) },
      wire: [{ unit: 1 }, {}],
      issues: [at('required', 1, 'unit')],
    },
    {
      name: 'a missing member of a union variant',
      schema: output,
      wire: { mode: 'voltage10' },
      issues: [at('required', 'volts')],
    },
  ],
  type: [
    { name: 'the value itself', schema: prim('bool'), wire: 'true', issues: [at('type')] },
    { name: 'null for a struct', schema: struct({}), wire: null, issues: [at('type')] },
    { name: 'an array for a struct', schema: struct({}), wire: [], issues: [at('type')] },
    {
      name: 'an object for an array',
      schema: { type: 'array', items: prim('bool') },
      wire: {},
      issues: [at('type')],
    },
    { name: 'an array for a record', schema: rates, wire: [], issues: [at('type')] },
    { name: 'a string for a union', schema: output, wire: 'off', issues: [at('type')] },
    {
      name: 'a record value',
      schema: rates,
      wire: { fast: '100' },
      issues: [at('type', 'fast')],
    },
  ],
  'union-tag': [
    {
      name: 'an unknown tag',
      schema: struct({ output }),
      wire: { output: { mode: 'current' } },
      issues: [at('union-tag', 'output', 'mode')],
    },
    {
      name: 'a tag every JS object inherits',
      schema: output,
      wire: { mode: 'toString' },
      issues: [at('union-tag', 'mode')],
    },
    {
      name: 'a missing tag',
      schema: output,
      wire: { volts: 1 },
      issues: [at('union-tag', 'mode')],
    },
  ],
  "a format's own range": [
    { name: 'uint16 above', schema: prim('uint16'), wire: 70_000, issues: [at('max')] },
    { name: 'uint16 below', schema: prim('uint16'), wire: -1, issues: [at('min')] },
  ],
};

describe.each(Object.entries({ ...shapeFixtures, ...limitFixtures }))(
  'checkValue: %s',
  (_code, fixtures) => {
    it.each(fixtures)('[06 §6] $name: path and code', ({ schema, wire, issues }) => {
      expect(found(schema, wire)).toEqual(sorted(issues));
    });
  },
);

describe('checkValue: advisory', () => {
  it.each(Object.values(limitFixtures).flat())(
    '[06 §6] skips unknown fields and limits: $name',
    ({ schema, wire }) => {
      expect(found(schema, wire, 'advisory')).toEqual([]);
    },
  );

  it.each(Object.values(shapeFixtures).flat())(
    "[06 §6] keeps shape and a format's own range: $name",
    ({ schema, wire, issues }) => {
      expect(found(schema, wire, 'advisory')).toEqual(sorted(issues));
    },
  );

  it('[06 §5] is the mode without a `limits` option', () => {
    const schema = struct({ port: prim('uint16', { max: 10 }) });
    const wire = { port: 11, extra: true };

    expect(checkValue(schema, wire)).toEqual([]);
    expect(checkValue(schema, wire, {})).toEqual([]);
  });
});

describe('checkValue: what passes', () => {
  it.each<[string, ValueSchema, Value]>([
    ['a number equal to min and max', prim('uint8', { min: 5, max: 5 }), 5],
    ['a string of exactly maxLength', prim('string', { maxLength: 3 }), 'abc'],
    ['a whole match of the pattern', prim('string', { pattern: 'a|b+' }), 'bbb'],
    ['a listed enum value', prim('uint32', { enumValues: [9600] }), 9600],
    ['a full record', rates, { fast: 1, medium: 2 }],
    ['a union value, its tag not an unknown field', output, { mode: 'voltage10', volts: 10 }],
    ['any unit, which is never enforced', prim('uint8', { unit: '%' }), 200],
  ])('[06 §6] %s, with binding limits', (_name, schema, wire) => {
    expect(found(schema, wire)).toEqual([]);
  });
});

describe('checkValue: record', () => {
  it('[06 §6] a key outside keys.pattern is `pattern` at that key’s path', () => {
    expect(found(struct({ rates }), { rates: { 'No 1': 1 } })).toEqual([
      at('pattern', 'rates', 'No 1'),
    ]);
  });

  it('[06 §3] a key over keys.maxLength is `max-length` at that key’s path', () => {
    expect(found(rates, { toolongkey: 1 })).toEqual([at('max-length', 'toolongkey')]);
  });

  it('[06 §6] maxLength counts entries', () => {
    expect(found(struct({ rates }), { rates: { a: 1, b: 2, c: 3 } })).toEqual([
      at('max-length', 'rates'),
    ]);
  });

  it('[06 §6] key limits and the entry count are skipped when advisory', () => {
    expect(found(rates, { 'No 1': 1, toolongkey: 2, c: 3 }, 'advisory')).toEqual([]);
  });
});

describe('checkValue: every issue', () => {
  it('[06 §6] is reported at once', () => {
    const schema = struct({
      name: prim('string', { maxLength: 1, pattern: '[a-z]+' }),
      port: prim('uint16'),
      list: { type: 'array', items: prim('bool') },
    });

    expect(found(schema, { name: '12', list: [1, true, 'x'], extra: 0 })).toEqual(
      sorted([
        at('max-length', 'name'),
        at('pattern', 'name'),
        at('required', 'port'),
        at('type', 'list', 0),
        at('type', 'list', 2),
        at('unknown-field', 'extra'),
      ]),
    );
  });

  it('[06 §5] the YAML example gives exactly its three issues, with their messages', () => {
    const schema = struct({
      transport: struct({ host: prim('string'), port: prim('uint16') }),
      devices: {
        type: 'array',
        items: struct({ unit: prim('uint8', { min: 1 }), definition: prim('string') }),
      },
    });
    const body = {
      transport: { host: '127.0.0.1', port: 70_000, timeout: 50 },
      devices: [{ unit: 0, definition: 'modbus/unipi/brain-s107' }],
    };

    const issues = checkValue(schema, body, { limits: 'binding' }).map((issue) => ({
      path: issue.path,
      code: issue.code,
      message: english(issue.message),
    }));

    expect(issues).toHaveLength(3);
    expect(issues).toEqual(
      expect.arrayContaining([
        { path: ['transport', 'port'], code: 'max', message: 'At most 65535' },
        { path: ['transport', 'timeout'], code: 'unknown-field', message: 'Unknown field' },
        { path: ['devices', 0, 'unit'], code: 'min', message: 'At least 1' },
      ]),
    );
  });

  it.each(Object.entries({ ...shapeFixtures, ...limitFixtures }))(
    '[06 §5] has a message with English text: %s',
    (_code, fixtures) => {
      for (const { schema, wire } of fixtures) {
        const issues = checkValue(schema, wire, { limits: 'binding' });

        expect(issues).not.toHaveLength(0);
        for (const issue of issues) expect(english(issue.message)).toMatch(/\S/);
      }
    },
  );
});

describe('checkValue: secret ref', () => {
  const password = prim('string', {
    sensitive: true,
    maxLength: 1,
    pattern: 'x',
    enumValues: ['x'],
  });
  const schema = struct({ password, key: prim('bytes', { sensitive: true, maxLength: 1 }) });
  const ref = { $secret: 'k7f3q2mxa9' };

  it.each<Limits>(['advisory', 'binding'])(
    '[06 §5] passes in a sensitive member with no limits applied (%s)',
    (limits) => {
      expect(found(schema, { password: ref, key: ref }, limits)).toEqual([]);
    },
  );

  it('[06 §5] a value given in place of a ref is still checked', () => {
    expect(found(schema, { password: 'x', key: 'AQI=' })).toEqual([at('max-length', 'key')]);
  });

  it('[06 §5] is `type` in a member that is not sensitive', () => {
    expect(found(struct({ label: prim('string') }), { label: ref })).toEqual([at('type', 'label')]);
  });

  it('[06 §5] is `type` when `$secret` is not a string', () => {
    expect(found(schema, { password: { $secret: 1 }, key: ref })).toEqual([at('type', 'password')]);
  });
});

describe('checkValue: omitted members', () => {
  const schema = struct({
    plain: prim('bool'),
    preset: prim('bool', { default: false }),
    note: prim('string', { optional: true }),
  });

  it('[06 §4] a member with `default` or `optional` may be omitted, a plain one not', () => {
    expect(found(schema, {})).toEqual([at('required', 'plain')]);
  });

  it('[06 §4] a member with `default` or `optional` is checked when sent', () => {
    expect(found(schema, { plain: true, preset: 1, note: 2 })).toEqual(
      sorted([at('type', 'preset'), at('type', 'note')]),
    );
  });
});

describe('checkValue: primitive formats', () => {
  it.each<[PrimitiveFormat, Value[]]>([
    ['bool', [true, false]],
    ['string', ['', 'a']],
    ['bytes', ['', 'AQL/', 'AQI=', 'AQ==']],
    ['tlv8', ['', 'AQL/', 'AQ==']],
    ['int8', [-128, 127]],
    ['int16', [-32_768, 32_767]],
    ['int32', [-2_147_483_648, 2_147_483_647]],
    ['int64', ['0', '-9223372036854775808', '9223372036854775807']],
    ['uint8', [0, 255]],
    ['uint16', [0, 65_535]],
    ['uint32', [0, 4_294_967_295]],
    ['uint64', ['0', '18446744073709551615']],
    ['float32', [0, -1.5, 3e38]],
    ['float64', [0, -1.5, 1e300]],
    ['timestamp', [0, 4_294_967_295]],
    ['json', [null, 1, 'a', [true], { a: { b: [] } }]],
    ['text', ['Label', { en: 'Label', cs: 'Popis' }]],
    ['schema', [{ type: 'void' }, { type: 'primitive', format: 'bool' }]],
  ])('[06 §2] %s accepts its wire form', (format, wires) => {
    for (const wire of wires) expect(found(prim(format), wire), JSON.stringify(wire)).toEqual([]);
  });

  it.each<[PrimitiveFormat, Value[]]>([
    ['bool', [0, 'true', null]],
    ['string', [1, null, ['a']]],
    ['bytes', [[1, 2, 255], 'AQI', 'AQL_', 'not base64!']],
    ['tlv8', [1, 'AQI']],
    ['int8', ['1', 1.5]],
    ['int16', ['1', 1.5]],
    ['int32', ['1', 1.5]],
    ['int64', [1, '', ' 1', '1.5', '0x10', '1e3', 'abc']],
    ['uint8', ['1', 1.5]],
    ['uint16', ['1', 1.5]],
    ['uint32', ['1', 1.5]],
    ['uint64', [1, '', '0x10', 'abc']],
    ['float32', ['1.5', null]],
    ['float64', ['1.5', null]],
    ['timestamp', ['2026-12-22T00:00:00Z', 1.5]],
    ['text', [1, null, { cs: 'Popis' }, { en: 1 }]],
    ['schema', [1, 'bool', {}, { type: 'nope' }]],
  ])('[06 §2] %s rejects other forms as `type`', (format, wires) => {
    for (const wire of wires) {
      expect(found(prim(format), wire), JSON.stringify(wire)).toEqual([at('type')]);
    }
  });

  it.each<[PrimitiveFormat, IssueCode, Value]>([
    ['int8', 'min', -129],
    ['int8', 'max', 128],
    ['int16', 'min', -32_769],
    ['int16', 'max', 32_768],
    ['int32', 'min', -2_147_483_649],
    ['int32', 'max', 2_147_483_648],
    ['int64', 'min', '-9223372036854775809'],
    ['int64', 'max', '9223372036854775808'],
    ['uint8', 'min', -1],
    ['uint8', 'max', 256],
    ['uint16', 'max', 65_536],
    ['uint32', 'min', -1],
    ['uint32', 'max', 4_294_967_296],
    ['uint64', 'min', '-1'],
    ['uint64', 'max', '18446744073709551616'],
    ['float32', 'min', -1e39],
    ['float32', 'max', 1e39],
    ['timestamp', 'min', -1],
    ['timestamp', 'max', 4_294_967_296],
  ])('[06 §2] %s is `%s` outside its range in both modes: %s', (format, code, wire) => {
    expect(found(prim(format), wire, 'advisory')).toEqual([at(code)]);
    expect(found(prim(format), wire, 'binding')).toEqual([at(code)]);
  });

  it.each<PrimitiveFormat>(['bytes', 'tlv8'])(
    '[06 §2] %s maxLength counts decoded bytes',
    (format) => {
      const schema = prim(format, { maxLength: 3 });

      expect(found(schema, 'AQL/')).toEqual([]);
      expect(found(schema, 'AQL/AQ==')).toEqual([at('max-length')]);
    },
  );
});
