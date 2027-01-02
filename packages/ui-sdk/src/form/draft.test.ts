import {
  checkValue,
  type PrimitiveSchema,
  type StructSchema,
  type Value,
  type ValueSchema,
} from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import { checkDraft } from './check-draft.js';
import { draftOf } from './draft.js';
import { shownEntry } from './shown-entry.js';

const STRING: PrimitiveSchema = { type: 'primitive', format: 'string' };
const BOOL: PrimitiveSchema = { type: 'primitive', format: 'bool' };
const UINT16: PrimitiveSchema = { type: 'primitive', format: 'uint16' };

const struct = (fields: StructSchema['fields']): StructSchema => ({ type: 'struct', fields });

/** The value of a form that the user opened and left alone. */
function untouched(schema: ValueSchema, value?: Value): Value {
  const checked = checkDraft(schema, draftOf(schema, value), 'binding');
  if (!checked.ok) throw new Error(JSON.stringify(checked.issues));
  return checked.value;
}

describe('draftOf', () => {
  it('[06 §4] a member with a default shows it', () => {
    const retries: PrimitiveSchema = { ...UINT16, default: 3 };
    const draft = draftOf(struct({ retries }));

    if (draft.kind !== 'struct' || draft.fields['retries'] === undefined) {
      throw new Error('no such field');
    }
    expect(shownEntry(retries, draft.fields['retries']).text).toBe('3');
  });

  it('[06 §4] a form of defaults that is left alone passes `checkValue`', () => {
    const defaults = { retries: 3, label: '', active: true };
    const schema = struct({
      retries: { ...UINT16, default: defaults.retries },
      label: { ...STRING, default: defaults.label },
      active: { ...BOOL, default: defaults.active },
    });

    const value = untouched(schema);

    expect(checkValue(schema, value, { limits: 'binding' })).toEqual([]);
    // a default may be sent or left out: decode fills it in
    expect(Object.assign({}, defaults, value)).toEqual(defaults);
  });

  it('[06 §4] a plain bool starts as `false` and is in the value', () => {
    expect(untouched(struct({ on: BOOL }))).toEqual({ on: false });
  });

  it('[06 §4] an optional bool is absent until it is picked', () => {
    expect(untouched(struct({ on: { ...BOOL, optional: true } }))).toEqual({});
  });

  it('[06 §4] an optional member that was never filled in is absent', () => {
    const optional = { optional: true } as const;
    const schema = struct({
      note: { ...STRING, ...optional },
      level: { ...UINT16, ...optional },
      transport: { ...struct({ host: STRING }), ...optional },
      names: { type: 'array', items: STRING, ...optional },
      rates: { type: 'record', values: UINT16, ...optional },
    });

    expect(untouched(schema)).toEqual({});
  });

  it('[06 §4] a member that the api fills with the caller is not in the value', () => {
    const actor: StructSchema = { ...struct({ realm: STRING }), optional: true, actor: true };

    expect(untouched(struct({ actor, on: BOOL }))).toEqual({ on: false });
  });

  it('[06 §4] a given value that is left alone is sent back as it was', () => {
    const schema = struct({
      level: UINT16,
      big: { type: 'primitive', format: 'int64' },
      name: { type: 'primitive', format: 'text' },
      extra: { type: 'primitive', format: 'json' },
      at: { type: 'primitive', format: 'timestamp' },
      output: {
        type: 'union',
        tag: 'mode',
        variants: { voltage: struct({ volts: UINT16 }), off: struct({}) },
      },
      names: { type: 'array', items: STRING },
      rates: { type: 'record', values: UINT16 },
    });
    const value = {
      level: 0,
      big: '9007199254740993',
      name: { en: 'Hall', cs: 'Hala' },
      extra: { a: [1, null, 'x'] },
      at: 1_798_902_245,
      output: { mode: 'voltage', volts: 5 },
      names: ['b', 'a', ''],
      rates: { fast: 100, medium: 500 },
    };

    expect(untouched(schema, value)).toEqual(value);
  });

  it('[03 §4] a secret ref that is left alone is sent back as it was', () => {
    const schema = struct({ password: { ...STRING, sensitive: true }, host: STRING });
    const value = { password: { $secret: 'k7f3q2mxa9' }, host: '10.0.0.7' };

    expect(untouched(schema, value)).toEqual(value);
  });
});
