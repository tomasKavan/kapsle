import type { Issue, PrimitiveSchema, StructSchema, Value } from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import type { DraftEdit, FieldPath } from './edit-draft.js';
import {
  answerForm,
  editForm,
  startForm,
  submitForm,
  type FormSpec,
  type FormState,
} from './form-state.js';
import type { PlacedIssue } from './place-issues.js';

const STRING: PrimitiveSchema = { type: 'primitive', format: 'string' };
const UINT8: PrimitiveSchema = { type: 'primitive', format: 'uint8' };

const schema: StructSchema = {
  type: 'struct',
  fields: {
    name: STRING,
    level: { ...UINT8, max: 10 },
    devices: {
      type: 'array',
      items: { type: 'struct', fields: { unit: UINT8 } },
      optional: true,
    },
  },
};
const spec: FormSpec = { schema, limits: 'binding' };
const GOOD = { name: 'a', level: 1 };

const type = (text: string): DraftEdit => ({ kind: 'type', text });
/** Where the issues are, with their codes. */
const placesOf = (issues: readonly PlacedIssue[]): readonly (readonly [FieldPath, string])[] =>
  issues.map(({ at, issue }) => [at, issue.code]);
const refused = (...path: Issue['path']): Issue => ({
  path,
  code: 'rule',
  rule: 'taken',
  message: 'Already taken',
});
/** After a first try to submit. */
const tried = (value?: Value): FormState => submitForm(spec, startForm(spec, value)).state;

describe('a form before the first try to submit', () => {
  it('[34-02-02 §9.3] a form that was just opened shows no error', () => {
    expect(startForm(spec)).toMatchObject({ tried: false, ownIssues: [], serverIssues: [] });
  });

  it('[34-02-02 §9.3] a wrong edit shows no error yet', () => {
    const state = editForm(spec, startForm(spec, GOOD), ['level'], type('50'));

    expect(state).toMatchObject({ tried: false, ownIssues: [] });
  });
});

describe('a try to submit', () => {
  it('[06 §5] with issues it gives no value, and every wrong field has its error', () => {
    const { state, value } = submitForm(spec, startForm(spec));

    expect(value).toBeUndefined();
    expect(state.tried).toBe(true);
    expect(placesOf(state.ownIssues)).toEqual([
      [['name'], 'required'],
      [['level'], 'required'],
    ]);
  });

  it('[06 §5] without issues it gives the value', () => {
    const edited = editForm(spec, startForm(spec, GOOD), ['level'], type('7'));

    const { state, value } = submitForm(spec, edited);

    expect(value).toEqual({ name: 'a', level: 7 });
    expect(state.ownIssues).toEqual([]);
  });

  it.each([false, 0, '', null])('[06 §5] %j is a value too', (value) => {
    const any: FormSpec = { schema: { type: 'primitive', format: 'json' }, limits: 'binding' };

    expect(submitForm(any, startForm(any, value)).value).toBe(value);
  });

  it('[06 §5.1] the limits are those the caller names', () => {
    const above = { name: 'a', level: 50 };
    const advisory: FormSpec = { schema, limits: 'advisory' };

    expect(submitForm(advisory, startForm(advisory, above)).value).toEqual(above);
    expect(submitForm(spec, startForm(spec, above)).value).toBeUndefined();
  });
});

describe('a form after the first try to submit', () => {
  it('[34-02-02 §9.3] a field put right loses its error, the others keep theirs', () => {
    const state = editForm(spec, tried(), ['level'], type('7'));

    expect(placesOf(state.ownIssues)).toEqual([[['name'], 'required']]);
  });

  it('[06 §5.2] [34-02-02 §9.3] each edit is checked at once', () => {
    const wrong = editForm(spec, tried(GOOD), ['level'], type('50'));
    expect(placesOf(wrong.ownIssues)).toEqual([[['level'], 'max']]);

    const worse = editForm(spec, wrong, ['level'], type('abc'));
    expect(placesOf(worse.ownIssues)).toEqual([[['level'], 'type']]);

    expect(editForm(spec, worse, ['level'], type('5')).ownIssues).toEqual([]);
  });
});

describe('an answer of the server', () => {
  it('[34-02-02 §9.3] its issue is on its field, also before a try to submit', () => {
    const state = answerForm(spec, startForm(spec), [refused('name')]);

    expect(state.serverIssues).toEqual([{ at: ['name'], onKey: false, issue: refused('name') }]);
    expect(state).toMatchObject({ tried: false, ownIssues: [] });
  });

  it('[34-04-04 §4.3] an issue without a field is at the form', () => {
    const state = answerForm(spec, startForm(spec, GOOD), [refused('elsewhere')]);

    expect(placesOf(state.serverIssues)).toEqual([[[], 'rule']]);
  });

  it('[34-02-02 §9.3] an edit of the field ends its issue, one of another field does not', () => {
    const answered = answerForm(spec, tried(GOOD), [refused('name'), refused('level')]);

    const state = editForm(spec, answered, ['name'], type('b'));

    expect(placesOf(state.serverIssues)).toEqual([[['level'], 'rule']]);
  });

  it('[34-02-02 §9.3] an edit of the rows ends the issues inside them', () => {
    const value = { ...GOOD, devices: [{ unit: 1 }, { unit: 2 }] };
    const answered = answerForm(spec, tried(value), [refused('devices', 1, 'unit')]);

    const state = editForm(spec, answered, ['devices'], { kind: 'remove-row', row: 0 });

    expect(state.serverIssues).toEqual([]);
  });

  it('[34-02-02 §9.3] a new answer replaces the one before', () => {
    const first = answerForm(spec, tried(GOOD), [refused('name')]);

    expect(placesOf(answerForm(spec, first, [refused('level')]).serverIssues)).toEqual([
      [['level'], 'rule'],
    ]);
    expect(answerForm(spec, first, []).serverIssues).toEqual([]);
  });

  it('[06 §5] its issue does not stop the next try: the server checks again', () => {
    const answered = answerForm(spec, tried(GOOD), [refused('name')]);

    const { state, value } = submitForm(spec, answered);

    expect(value).toEqual(GOOD);
    expect(state.serverIssues).toEqual([]);
  });
});
