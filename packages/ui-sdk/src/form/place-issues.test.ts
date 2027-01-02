import {
  checkValue,
  type Issue,
  type IssueCode,
  type PrimitiveSchema,
  type StructSchema,
  type Value,
  type ValueSchema,
} from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import { draftOf } from './draft.js';
import type { FieldPath } from './edit-draft.js';
import { placeIssues, type PlacedIssue } from './place-issues.js';

const STRING: PrimitiveSchema = { type: 'primitive', format: 'string' };
const UINT16: PrimitiveSchema = { type: 'primitive', format: 'uint16' };

const struct = (fields: StructSchema['fields']): StructSchema => ({ type: 'struct', fields });

const issue = (path: Issue['path'], code: IssueCode = 'type'): Issue => ({
  path,
  code,
  message: 'Wrong',
});

const SCHEMA = struct({
  name: { type: 'primitive', format: 'text' },
  extra: { type: 'primitive', format: 'json' },
  transport: struct({ port: UINT16 }),
  devices: { type: 'array', items: struct({ unit: UINT16 }) },
  rates: { type: 'record', values: UINT16 },
  zones: { type: 'record', values: struct({ level: UINT16 }) },
  output: {
    type: 'union',
    tag: 'mode',
    variants: { voltage: struct({ volts: UINT16 }), current: struct({ amps: UINT16 }) },
  },
});
const VALUE: Value = {
  name: { en: 'Hall', cs: 'Hala' },
  extra: { a: 1 },
  transport: { port: 1 },
  devices: [{ unit: 1 }, { unit: 2 }],
  rates: { fast: 100, medium: 500 },
  zones: { hall: { level: 1 }, attic: { level: 2 } },
  output: { mode: 'voltage', volts: 5 },
};

const placed = (...issues: readonly Issue[]): readonly PlacedIssue[] =>
  placeIssues(SCHEMA, draftOf(SCHEMA, VALUE), issues);

/** Places what `checkValue` finds in a record. */
function inRecord(
  values: ValueSchema,
  value: Readonly<Record<string, Value>>,
): readonly PlacedIssue[] {
  const schema: ValueSchema = { type: 'record', values, keys: { pattern: '[a-z]+' } };
  const found = checkValue(schema, value, { limits: 'binding' });
  return placeIssues(schema, draftOf(schema, value), found);
}

describe('placeIssues', () => {
  const places: readonly (readonly [what: string, path: Issue['path'], at: FieldPath])[] = [
    ['in a nested struct', ['transport', 'port'], ['transport', 'port']],
    ['in an item of an array', ['devices', 1, 'unit'], ['devices', 1, 'unit']],
    ['at a value of a record: its row', ['rates', 'medium'], ['rates', 1]],
    ['in a value of a record', ['zones', 'attic', 'level'], ['zones', 1, 'level']],
    ['at a field of a variant', ['output', 'volts'], ['output', 'volts']],
    ['at one language of a text: the field', ['name', 'cs'], ['name']],
    ['inside a json: the field', ['extra', 'a'], ['extra']],
    ['at the value itself: the form', [], []],
  ];
  it.each(places)('[06 §5] an issue %s', (_what, path, at) => {
    const given = issue(path);

    expect(placed(given)).toEqual([{ at, onKey: false, issue: given }]);
  });

  it('[06 §5] `union-tag` is at the selector', () => {
    const given = issue(['output', 'mode'], 'union-tag');

    expect(placed(given)).toEqual([{ at: ['output', 'mode'], onKey: false, issue: given }]);
  });

  it('[06 §5] a wrong key of a record is at its key, a wrong value at the value', () => {
    expect(inRecord(UINT16, { ok: 1, 'Not ok': 2 })).toMatchObject([
      { at: [1], onKey: true, issue: { code: 'pattern' } },
    ]);
    expect(inRecord(UINT16, { ok: 1, high: 70_000 })).toMatchObject([
      { at: [1], onKey: false, issue: { code: 'max' } },
    ]);
  });

  it('[06 §5] the key and the value are told apart when both have a pattern', () => {
    const digits: PrimitiveSchema = { ...STRING, pattern: '[0-9]+' };

    expect(inRecord(digits, { 'Not ok': '1' })).toMatchObject([{ at: [0], onKey: true }]);
    expect(inRecord(digits, { ok: 'x' })).toMatchObject([{ at: [0], onKey: false }]);
  });

  it.each([[['nope']], [['nope', 'deep']], [['drivers', 'ext1']]])(
    '[34-04-04 §4.3] an issue without a field of its own is at the form: %j',
    (path) => {
      const given = issue(path, 'rule');

      expect(placed(given)).toEqual([{ at: [], onKey: false, issue: given }]);
    },
  );

  const gone: readonly (readonly [what: string, path: Issue['path']])[] = [
    ['a row that is not there', ['devices', 9, 'unit']],
    ['a key that is not there', ['rates', 'gone']],
    ['a variant that is not picked', ['output', 'amps']],
  ];
  it.each(gone)('[34-04-04 §4.3] an issue at %s is not lost', (_what, path) => {
    const given = issue(path);

    const [only, ...others] = placed(given);

    expect(others).toEqual([]);
    expect(only?.issue).toEqual(given);
    // a place that is on the page: the form, or the field around it
    expect([[], path.slice(0, 1)]).toContainEqual(only?.at);
  });

  it('[06 §5] several issues keep their order, also two at one field', () => {
    const given = [
      issue(['transport', 'port'], 'max'),
      issue(['name', 'cs'], 'max-length'),
      issue(['name', 'en'], 'pattern'),
    ];

    expect(placed(...given).map((it) => it.issue)).toEqual(given);
    expect(placed()).toEqual([]);
  });
});
