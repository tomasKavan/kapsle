import type { PrimitiveSchema, Value } from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import { draftOf } from './draft.js';
import { editDraft } from './edit-draft.js';
import { shownEntry, type ShownEntry } from './shown-entry.js';

const PASSWORD: PrimitiveSchema = { type: 'primitive', format: 'string', sensitive: true };

const shown = (schema: PrimitiveSchema, value?: Value): ShownEntry =>
  shownEntry(schema, draftOf(schema, value));

describe('shownEntry', () => {
  it.each([
    ['the stored value', 'hunter2', 'hunter2'],
    ['a ref to it', { $secret: 'k7f3q2mxa9' }, 'k7f3q2mxa9'],
  ])(
    '[06 §4] of a sensitive member %s is not shown, only that it is set',
    (_what, value, secret) => {
      const entry = shown(PASSWORD, value);

      expect(entry).toMatchObject({ text: '', isSet: true });
      expect(JSON.stringify(entry)).not.toContain(secret);
    },
  );

  it('[06 §4] a sensitive member without a value is not set', () => {
    expect(shown(PASSWORD)).toMatchObject({ text: '', isSet: false });
  });

  it('[06 §4] of a sensitive member the input holds what the user types', () => {
    const draft = editDraft(PASSWORD, draftOf(PASSWORD, { $secret: 'k7f3q2mxa9' }), [], {
      kind: 'type',
      text: 'n3w',
    });

    expect(shownEntry(PASSWORD, draft).text).toBe('n3w');
  });

  it.each([
    ['uint16', 0, '0'],
    ['float32', 21.5, '21.5'],
    ['int64', '9007199254740993', '9007199254740993'],
    ['string', 'Hall', 'Hall'],
    ['bytes', 'AQL/', 'AQL/'],
    ['text', 'Hall', 'Hall'],
  ] as const)('[06 §2] a %s of %j is shown as "%s"', (format, value, text) => {
    expect(shown({ type: 'primitive', format }, value)).toEqual({
      text,
      isJson: false,
      isSet: false,
    });
  });

  it('[06 §2] a timestamp is shown as a date and time, not as seconds', () => {
    const seconds = new Date(2027, 0, 2, 15, 4, 5).getTime() / 1000;

    expect(shown({ type: 'primitive', format: 'timestamp' }, seconds).text).toBe(
      '2027-01-02T15:04:05',
    );
  });

  it.each([
    ['json', { scan: [1, 2] }],
    ['schema', { type: 'primitive', format: 'bool' }],
    ['text', { en: 'Hall', cs: 'Hala' }],
  ] as const)('[06 §4] a %s that is an object is shown as JSON', (format, value) => {
    const entry = shown({ type: 'primitive', format }, value);

    expect(entry.isJson).toBe(true);
    expect(JSON.parse(entry.text)).toEqual(value);
  });

  it('[06 §4] nothing entered is an empty input', () => {
    expect(shown({ type: 'primitive', format: 'uint16' }).text).toBe('');
  });

  it('[06 §4] what the user typed stays as typed, also when it is no number', () => {
    const schema: PrimitiveSchema = { type: 'primitive', format: 'float32' };
    for (const text of ['-', '1.', '12abc']) {
      const draft = editDraft(schema, draftOf(schema, 5), [], { kind: 'type', text });

      expect(shownEntry(schema, draft).text).toBe(text);
    }
  });
});
