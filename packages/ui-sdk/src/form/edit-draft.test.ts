import type {
  PrimitiveSchema,
  RecordSchema,
  StructSchema,
  UnionSchema,
  Value,
  ValueSchema,
} from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import { checkDraft, type CheckedDraft } from './check-draft.js';
import { draftOf, type Draft } from './draft.js';
import { editDraft, type DraftEdit, type FieldPath } from './edit-draft.js';

const STRING: PrimitiveSchema = { type: 'primitive', format: 'string' };
const BOOL: PrimitiveSchema = { type: 'primitive', format: 'bool' };
const UINT16: PrimitiveSchema = { type: 'primitive', format: 'uint16' };
const FLOAT32: PrimitiveSchema = { type: 'primitive', format: 'float32' };

const struct = (fields: StructSchema['fields']): StructSchema => ({ type: 'struct', fields });
const primitive = (format: PrimitiveSchema['format']): PrimitiveSchema => ({
  type: 'primitive',
  format,
});
const type = (text: string): DraftEdit => ({ kind: 'type', text });
const pick = (value: Value): DraftEdit => ({ kind: 'pick', value });

type Step = readonly [at: FieldPath, edit: DraftEdit];

const edited = (schema: ValueSchema, draft: Draft, steps: readonly Step[]): Draft =>
  steps.reduce((now, [at, edit]) => editDraft(schema, now, at, edit), draft);

const check = (schema: ValueSchema, draft: Draft): CheckedDraft =>
  checkDraft(schema, draft, 'binding');

/** The value after the edits. */
function valueAfter(schema: ValueSchema, value: Value | undefined, ...steps: Step[]): Value {
  const checked = check(schema, edited(schema, draftOf(schema, value), steps));
  if (!checked.ok) throw new Error(JSON.stringify(checked.issues));
  return checked.value;
}

/** What is wrong after the edits: where, and the code. */
function issuesAfter(
  schema: ValueSchema,
  value: Value | undefined,
  ...steps: Step[]
): readonly (readonly [at: FieldPath, code: string])[] {
  const checked = check(schema, edited(schema, draftOf(schema, value), steps));
  if (checked.ok) throw new Error(`no issue: ${JSON.stringify(checked.value)}`);
  return checked.issues.map(({ at, issue }) => [at, issue.code]);
}

describe('editDraft: a single value', () => {
  it.each([
    ['0', 0],
    ['21.5', 21.5],
    ['-3', -3],
  ])('[06 §2] a number input gives a number: "%s"', (text, value) => {
    expect(valueAfter(struct({ n: FLOAT32 }), { n: 7 }, [['n'], type(text)])).toEqual({ n: value });
  });

  it.each(['abc', '-', '12abc', 'NaN', 'Infinity'])(
    '[06 §2] "%s" is no number, so it is an issue',
    (text) => {
      expect(issuesAfter(struct({ n: FLOAT32 }), { n: 7 }, [['n'], type(text)])).toEqual([
        [['n'], 'type'],
      ]);
    },
  );

  it.each(['', ' '])('[06 §2] a required number emptied to "%s" is an issue, never `0`', (text) => {
    expect(issuesAfter(struct({ n: FLOAT32 }), { n: 7 }, [['n'], type(text)])).toHaveLength(1);
  });

  it('[06 §2] an integer format takes no fraction', () => {
    expect(issuesAfter(struct({ n: UINT16 }), { n: 7 }, [['n'], type('1.5')])).toEqual([
      [['n'], 'type'],
    ]);
  });

  it.each([
    ['int64', '9007199254740993'],
    ['int64', '-9223372036854775808'],
    ['uint64', '18446744073709551615'],
  ] as const)('[06 §2] %s gives the decimal string without loss: %s', (format, text) => {
    expect(valueAfter(struct({ n: primitive(format) }), undefined, [['n'], type(text)])).toEqual({
      n: text,
    });
  });

  it.each([
    ['abc', 'type'],
    ['1.5', 'type'],
    ['9223372036854775808', 'max'],
  ])('[06 §2] "%s" is no int64: %s', (text, code) => {
    expect(issuesAfter(struct({ n: primitive('int64') }), undefined, [['n'], type(text)])).toEqual([
      [['n'], code],
    ]);
  });

  it('[06 §2] a select of numbers gives a number', () => {
    const baud = { ...UINT16, enumValues: [9600, 19200] };

    expect(valueAfter(struct({ baud }), undefined, [['baud'], pick(19200)])).toEqual({
      baud: 19200,
    });
  });

  it('[06 §4] a checkbox gives `true` and `false`', () => {
    const schema = struct({ on: BOOL });

    expect(valueAfter(schema, undefined, [['on'], pick(true)])).toEqual({ on: true });
    expect(valueAfter(schema, { on: true }, [['on'], pick(false)])).toEqual({ on: false });
  });

  it.each([
    ['2027-01-02T15:04:05', new Date(2027, 0, 2, 15, 4, 5)],
    // as a browser gives it when the seconds are 0
    ['2027-01-02T15:04', new Date(2027, 0, 2, 15, 4, 0)],
  ])('[06 §2] a timestamp gives epoch seconds: %s', (text, date) => {
    expect(
      valueAfter(struct({ at: primitive('timestamp') }), undefined, [['at'], type(text)]),
    ).toEqual({ at: date.getTime() / 1000 });
  });

  it('[06 §2] a text that is no date is an issue', () => {
    expect(
      issuesAfter(struct({ at: primitive('timestamp') }), undefined, [['at'], type('tomorrow')]),
    ).toEqual([[['at'], 'type']]);
  });

  it('[06 §2] bytes give base64 as typed; anything else is an issue', () => {
    const schema = struct({ key: primitive('bytes') });

    expect(valueAfter(schema, undefined, [['key'], type('AQL/')])).toEqual({ key: 'AQL/' });
    expect(issuesAfter(schema, undefined, [['key'], type('AQL')])).toEqual([[['key'], 'type']]);
  });

  const json: readonly (readonly [text: string, value: Value])[] = [
    ['{"a":[1,null]}', { a: [1, null] }],
    ['5', 5],
    ['"x"', 'x'],
    ['null', null],
    ['false', false],
  ];
  it.each(json)('[06 §4] json gives the parsed value: %s', (text, value) => {
    expect(
      valueAfter(struct({ raw: primitive('json') }), undefined, [['raw'], type(text)]),
    ).toEqual({ raw: value });
  });

  it.each(['json', 'schema'] as const)(
    '[06 §4] a text that is no JSON is an issue of a %s',
    (format) => {
      expect(
        issuesAfter(struct({ raw: primitive(format) }), undefined, [['raw'], type('{"a":')]),
      ).toEqual([[['raw'], 'type']]);
    },
  );

  it('[06 §4] a text is a string as typed; with several languages no language is lost', () => {
    const schema = struct({ name: primitive('text') });
    const both = { en: 'Hall', cs: 'Síň' };

    expect(valueAfter(schema, undefined, [['name'], type('{Hall}')])).toEqual({ name: '{Hall}' });
    expect(
      valueAfter(schema, { name: { en: 'Hall', cs: 'Hala' } }, [
        ['name'],
        type(JSON.stringify(both)),
      ]),
    ).toEqual({ name: both });
  });

  it.each([
    ['string', 'note'],
    ['uint16', 5],
    ['json', { a: 1 }],
    ['timestamp', 1_798_902_245],
  ] as const)('[06 §4] an optional %s that is emptied is absent', (format, value) => {
    const schema = struct({ it: { ...primitive(format), optional: true }, on: BOOL });

    expect(valueAfter(schema, { it: value, on: true }, [['it'], type('')])).toEqual({ on: true });
    expect(valueAfter(schema, { it: value, on: true }, [['it'], { kind: 'clear' }])).toEqual({
      on: true,
    });
  });

  it('[06 §4] an emptied string that is not optional is `""`', () => {
    expect(valueAfter(struct({ name: STRING }), { name: 'Hall' }, [['name'], type('')])).toEqual({
      name: '',
    });
  });

  it('[06 §4] an emptied number with a default is left to the default', () => {
    expect(
      valueAfter(struct({ n: { ...UINT16, default: 3 } }), { n: 7 }, [['n'], type('')]),
    ).toEqual({});
  });

  it('[03 §4] typing replaces a secret ref', () => {
    const schema = struct({ password: { ...STRING, sensitive: true } });

    expect(
      valueAfter(schema, { password: { $secret: 'k7f3q2mxa9' } }, [['password'], type('n3w')]),
    ).toEqual({ password: 'n3w' });
  });
});

describe('editDraft: a struct', () => {
  const schema = struct({
    name: STRING,
    transport: struct({ host: STRING, port: UINT16 }),
    retry: { ...struct({ on: BOOL, times: { ...UINT16, default: 3 } }), optional: true },
  });
  const value = { name: 'a', transport: { host: 'h', port: 1 } };

  it('[06 §4] an edit keeps the other members', () => {
    expect(valueAfter(schema, value, [['transport', 'port'], type('502')])).toEqual({
      name: 'a',
      transport: { host: 'h', port: 502 },
    });
  });

  it('[06 §4] an edit changes neither the draft nor the value it was given', () => {
    const given = structuredClone(value);
    const before = draftOf(schema, given);
    const copy = structuredClone(before);

    edited(schema, before, [
      [['name'], type('b')],
      [['transport', 'port'], type('502')],
    ]);

    expect(before).toEqual(copy);
    expect(given).toEqual(value);
  });

  it('[06 §4] an optional struct is opened with its defaults, and can be left out again', () => {
    const open: Step = [['retry'], { kind: 'open' }];

    expect(valueAfter(schema, value, open)).toMatchObject({ retry: { on: false } });
    expect(valueAfter(schema, value, open, [['retry', 'times'], type('5')])).toEqual({
      ...value,
      retry: { on: false, times: 5 },
    });
    expect(valueAfter(schema, value, open, [['retry'], { kind: 'clear' }])).toEqual(value);
  });

  it('[06 §4] a field that is not there, or an edit it cannot take, is a mistake of the caller', () => {
    const draft = draftOf(schema, value);

    expect(() => editDraft(schema, draft, ['nope'], type('x'))).toThrow();
    expect(() => editDraft(schema, draft, ['transport'], type('x'))).toThrow();
    expect(() => editDraft(schema, draft, ['name'], { kind: 'add-row' })).toThrow();
  });
});

describe('editDraft: a union', () => {
  const output: UnionSchema = {
    type: 'union',
    tag: 'mode',
    variants: {
      voltage: struct({ volts: UINT16, limit: { ...UINT16, optional: true } }),
      current: struct({ fused: BOOL, limit: { ...UINT16, optional: true } }),
    },
  };
  const schema = struct({ name: STRING, output });
  const selector: FieldPath = ['output', 'mode'];

  it('[06 §3] a picked variant is in the value with its tag and its fields', () => {
    expect(
      valueAfter(
        schema,
        undefined,
        [['name'], type('a')],
        [selector, pick('voltage')],
        [['output', 'volts'], type('5')],
      ),
    ).toEqual({ name: 'a', output: { mode: 'voltage', volts: 5 } });
  });

  it('[06 §3] another tag drops the fields of the old variant, also those of the same name', () => {
    const value = { name: 'a', output: { mode: 'voltage', volts: 5, limit: 9 } };

    expect(valueAfter(schema, value, [selector, pick('current')])).toEqual({
      name: 'a',
      output: { mode: 'current', fused: false },
    });
  });

  it('[06 §3] a union that is the whole form is edited the same way', () => {
    expect(
      valueAfter(output, undefined, [['mode'], pick('voltage')], [['volts'], type('5')]),
    ).toEqual({ mode: 'voltage', volts: 5 });
  });

  it('[06 §3] a union without a picked variant has an issue', () => {
    expect(issuesAfter(schema, { name: 'a' })).toHaveLength(1);
  });

  it('[06 §4] a variant that declares the tag itself gets it from the selector', () => {
    const declares: UnionSchema = {
      type: 'union',
      tag: 'mode',
      variants: {
        voltage: struct({ mode: { ...STRING, enumValues: ['voltage'] }, volts: UINT16 }),
      },
    };

    expect(
      valueAfter(declares, undefined, [['mode'], pick('voltage')], [['volts'], type('5')]),
    ).toEqual({ mode: 'voltage', volts: 5 });
  });
});

describe('editDraft: an array', () => {
  const schema = struct({ names: { type: 'array', items: STRING } });
  const names: FieldPath = ['names'];
  const value = { names: ['a', 'b', 'c'] };

  it('[06 §4] a row is added at the end and filled in', () => {
    expect(
      valueAfter(schema, value, [names, { kind: 'add-row' }], [['names', 3], type('d')]),
    ).toEqual({ names: ['a', 'b', 'c', 'd'] });
  });

  it('[06 §4] the first row of an array that was absent', () => {
    expect(
      valueAfter(schema, undefined, [names, { kind: 'add-row' }], [['names', 0], type('a')]),
    ).toEqual({ names: ['a'] });
  });

  it('[06 §4] a new row starts with its defaults', () => {
    const items = struct({ on: BOOL, unit: UINT16 });

    expect(
      valueAfter(
        struct({ devices: { type: 'array', items } }),
        undefined,
        [['devices'], { kind: 'add-row' }],
        [['devices', 0, 'unit'], type('1')],
      ),
    ).toEqual({ devices: [{ on: false, unit: 1 }] });
  });

  it('[06 §4] a row is removed; the others stay in order', () => {
    expect(valueAfter(schema, value, [names, { kind: 'remove-row', row: 1 }])).toEqual({
      names: ['a', 'c'],
    });
  });

  it.each([
    [0, 2, ['b', 'c', 'a']],
    [2, 0, ['c', 'a', 'b']],
    [1, 2, ['a', 'c', 'b']],
  ])('[06 §4] a row moves from %i to %i', (row, to, moved) => {
    expect(valueAfter(schema, value, [names, { kind: 'move-row', row, to }])).toEqual({
      names: moved,
    });
  });

  it('[06 §4] a row that moved takes what was typed in it along, and is still the same row', () => {
    const rowsOf = (draft: Draft): readonly number[] => {
      const field = draft.kind === 'struct' ? draft.fields['names'] : undefined;
      if (field?.kind !== 'array') throw new Error('no such array');
      return field.rows.map(({ id }) => id);
    };
    const before = draftOf(schema, value);
    const [a, b, c] = rowsOf(before);

    const after = edited(schema, before, [
      [['names', 0], type('first')],
      [names, { kind: 'move-row', row: 0, to: 2 }],
      [names, { kind: 'add-row' }],
    ]);

    expect(rowsOf(after).slice(0, 3)).toEqual([b, c, a]);
    expect(new Set(rowsOf(after)).size).toBe(4);
    expect(check(schema, editDraft(schema, after, ['names', 3], type('d')))).toEqual({
      ok: true,
      value: { names: ['b', 'c', 'first', 'd'] },
    });
  });
});

describe('editDraft: a record', () => {
  const rates: RecordSchema = { type: 'record', values: UINT16 };
  const at: FieldPath = ['rates'];
  const schema = struct({ rates });
  const value = { rates: { fast: 100, medium: 500, slow: 900 } };
  const rename = (row: number, key: string): Step => [at, { kind: 'rename-row', row, key }];

  function keysOf(draft: Draft): readonly string[] {
    const field = draft.kind === 'struct' ? draft.fields['rates'] : undefined;
    if (field?.kind !== 'record') throw new Error('no such record');
    return field.rows.map(({ key }) => key);
  }

  it('[06 §4] a row is added with its key and value', () => {
    expect(
      valueAfter(schema, { rates: { fast: 100 } }, [at, { kind: 'add-row' }], rename(1, 'slow'), [
        ['rates', 1],
        type('900'),
      ]),
    ).toEqual({ rates: { fast: 100, slow: 900 } });
  });

  it('[06 §4] a row is removed', () => {
    expect(valueAfter(schema, value, [at, { kind: 'remove-row', row: 1 }])).toEqual({
      rates: { fast: 100, slow: 900 },
    });
  });

  it('[06 §4] a renamed key keeps its value and its place', () => {
    // as JSON: the order of the keys counts
    expect(JSON.stringify(valueAfter(schema, value, rename(0, 'quick')))).toBe(
      JSON.stringify({ rates: { quick: 100, medium: 500, slow: 900 } }),
    );
  });

  it('[06 §4] the order of the rows stays, also with a key that is a number', () => {
    const draft = edited(schema, draftOf(schema, value), [rename(2, '1'), rename(1, '0')]);

    expect(keysOf(draft)).toEqual(['fast', '0', '1']);
  });

  it('[06 §4] a key that is there twice is an issue, and no row is lost', () => {
    const twice = edited(schema, draftOf(schema, value), [rename(2, 'fast')]);

    expect(check(schema, twice)).toMatchObject({
      ok: false,
      issues: [{ at: ['rates', 2], onKey: true, issue: { code: 'rule', rule: 'duplicate-key' } }],
    });
    expect(keysOf(twice)).toEqual(['fast', 'medium', 'fast']);
    expect(check(schema, edited(schema, twice, [rename(2, 'last')]))).toEqual({
      ok: true,
      value: { rates: { fast: 100, medium: 500, last: 900 } },
    });
  });

  it('[06 §4] the user chooses the keys: `__proto__` is one as any other', () => {
    const renamed = valueAfter(schema, { rates: { fast: 100 } }, rename(0, '__proto__'));

    expect(JSON.stringify(renamed)).toBe('{"rates":{"__proto__":100}}');
  });
});
