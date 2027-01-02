import { issueMessage, type Value } from '@kapsle/client';

import type { DraftEntry, StructDraft } from './draft.js';
import { draftPart, variantPart, type DraftPart } from './draft-part.js';
import type { FieldPath } from './edit-draft.js';
import type { PlacedIssue } from './place-issues.js';
import { readJson, readText } from './read-text.js';
import { isValueObject } from './value-shape.js';

/** A row of a record with the key of an earlier row, so it has no place in the value. */
export interface RepeatedRow {
  readonly at: FieldPath;
  readonly part: DraftPart;
}

/** What a draft holds. */
export interface DraftReading {
  /** Not checked yet. */
  readonly value: Value;
  /** The fields that give no value. In `value` they are `null`. */
  readonly unread: readonly PlacedIssue[];
  readonly repeated: readonly RepeatedRow[];
}

/** Collects what is wrong on the way. */
interface Found {
  readonly unread: PlacedIssue[];
  readonly repeated: RepeatedRow[];
}

/** Reads the value out of a draft. */
export function readDraft(part: DraftPart): DraftReading {
  const found: Found = { unread: [], repeated: [] };
  return { value: readWhole(part, [], found), ...found };
}

/** A value that cannot be left out: the form itself, or the one of a row. */
function readWhole(part: DraftPart, at: FieldPath, found: Found): Value {
  const value = read(part, at, found);
  if (value !== undefined) return value;
  if (part.schema.type === 'void') return null;
  // `checkValue` then misses the tag, which is at the selector
  if (part.schema.type === 'union') return {};
  return unread('required', at, found);
}

/** @returns `undefined` when it is absent */
function read(part: DraftPart, at: FieldPath, found: Found): Value | undefined {
  const { schema, draft } = part;
  switch (draft.kind) {
    case 'absent':
      return undefined;
    case 'value':
      return draft.value;
    case 'typed':
      if (draft.isJson) {
        const value = readJson(draft.text);
        // not `??`: `null` is a value
        return value === undefined ? unread('type', at, found) : value;
      }
      return schema.type === 'primitive' ? readText(schema.format, draft.text) : draft.text;
    case 'struct':
      return readStruct(part, draft, at, found);
    case 'union': {
      const variant = variantPart(part);
      const members = (variant && read(variant, at, found)) ?? {};
      const tag = schema.type === 'union' ? { [schema.tag]: draft.tag } : {};
      return { ...tag, ...(isValueObject(members) ? members : {}) };
    }
    case 'array':
      return draft.rows.map((_row, i) => readRow(part, [...at, i], i, found));
    case 'record':
      return readRecord(part, draft.rows, at, found);
  }
}

function readStruct(part: DraftPart, draft: StructDraft, at: FieldPath, found: Found): Value {
  const members = Object.keys(draft.fields).flatMap((name): [string, Value][] => {
    const field = draftPart(part, name);
    const value = field && read(field, [...at, name], found);
    return value === undefined ? [] : [[name, value]];
  });
  return Object.fromEntries([...members, ...Object.entries(draft.unknown)]);
}

function readRecord(
  part: DraftPart,
  rows: readonly DraftEntry[],
  at: FieldPath,
  found: Found,
): Value {
  const entries = new Map<string, Value>();
  rows.forEach(({ key }, i) => {
    const row = draftPart(part, i);
    if (!entries.has(key)) entries.set(key, readRow(part, [...at, i], i, found));
    else if (row !== undefined) found.repeated.push({ at: [...at, i], part: row });
  });
  return Object.fromEntries(entries);
}

function readRow(part: DraftPart, at: FieldPath, row: number, found: Found): Value {
  const value = draftPart(part, row);
  if (value === undefined) throw new Error(`no row ${String(row)}`);
  return readWhole(value, at, found);
}

function unread(code: 'required' | 'type', at: FieldPath, found: Found): null {
  const issue = { path: at, code, message: issueMessage({ code }) };
  found.unread.push({ at, onKey: false, issue });
  return null;
}
