import type { PrimitiveSchema, StructSchema } from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import { checkDraft } from './check-draft.js';
import { draftOf } from './draft.js';
import { editDraft } from './edit-draft.js';

const STRING: PrimitiveSchema = { type: 'primitive', format: 'string' };
const UINT8: PrimitiveSchema = { type: 'primitive', format: 'uint8' };

const struct = (fields: StructSchema['fields']): StructSchema => ({ type: 'struct', fields });

describe('checkDraft', () => {
  it('[06 §5.1] the limits of a schema count only when they are binding', () => {
    const schema = struct({ level: { ...UINT8, max: 10 } });
    const draft = draftOf(schema, { level: 50 });

    expect(checkDraft(schema, draft, 'advisory')).toEqual({ ok: true, value: { level: 50 } });
    expect(checkDraft(schema, draft, 'binding')).toMatchObject({
      ok: false,
      issues: [{ at: ['level'], issue: { code: 'max' } }],
    });
  });

  it.each(['advisory', 'binding'] as const)(
    '[06 §5] the range of the format itself always counts: %s',
    (limits) => {
      const schema = struct({ level: UINT8 });

      expect(checkDraft(schema, draftOf(schema, { level: 300 }), limits)).toMatchObject({
        ok: false,
        issues: [{ at: ['level'], issue: { code: 'max' } }],
      });
    },
  );

  it('[06 §5] every wrong field has its issue, not only the first', () => {
    const schema = struct({
      host: STRING,
      transport: struct({ port: UINT8, timeout: UINT8 }),
      level: UINT8,
    });
    const draft = editDraft(
      schema,
      draftOf(schema, { transport: { port: 300 }, level: 1 }),
      ['level'],
      { kind: 'type', text: 'abc' },
    );

    const checked = checkDraft(schema, draft, 'binding');

    if (checked.ok) throw new Error('it has no issue');
    expect(checked.issues.map(({ at, issue }) => `${at.join('.')}: ${issue.code}`).sort()).toEqual([
      'host: required',
      'level: type',
      'transport.port: max',
      'transport.timeout: required',
    ]);
  });

  it('[06 §5] the members of a required struct have their own issues from the start', () => {
    const schema = struct({ transport: struct({ host: STRING }) });

    expect(checkDraft(schema, draftOf(schema), 'binding')).toMatchObject({
      ok: false,
      issues: [{ at: ['transport', 'host'], issue: { code: 'required' } }],
    });
  });

  it('[06 §5] a member the schema does not know stays, and is an issue only when binding', () => {
    const schema = struct({ level: UINT8 });
    const value = { level: 1, scna: 5 };

    expect(checkDraft(schema, draftOf(schema, value), 'advisory')).toEqual({ ok: true, value });
    expect(checkDraft(schema, draftOf(schema, value), 'binding')).toMatchObject({
      ok: false,
      issues: [{ at: [], issue: { code: 'unknown-field', path: ['scna'] } }],
    });
  });

  it('[06 §5] too many rows are an issue of the array itself', () => {
    const schema = struct({ names: { type: 'array', items: STRING, maxLength: 1 } });

    expect(checkDraft(schema, draftOf(schema, { names: ['a', 'b'] }), 'binding')).toMatchObject({
      ok: false,
      issues: [{ at: ['names'], issue: { code: 'max-length' } }],
    });
  });
});
