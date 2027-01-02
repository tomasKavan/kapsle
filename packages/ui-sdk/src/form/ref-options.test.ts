import { describe, expect, it } from 'vitest';

import { refOptions } from './ref-options.js';
import type { RefAnswer } from './ref-source.js';

const LABEL = { en: 'Hall', cs: 'Hala' };
const LISTED: RefAnswer = {
  ok: true,
  choices: [
    { id: 'hall', label: LABEL, path: 'Ground' },
    { id: 7, label: 'Attic' },
  ],
};
const hall = { value: 'hall', label: LABEL, path: 'Ground', isMissing: false };
const attic = { value: 7, label: 'Attic', path: undefined, isMissing: false };

describe('refOptions', () => {
  it('[09 §3.13] a choice shows its label and path, and its value is its id', () => {
    expect(refOptions(LISTED, undefined)).toEqual([hall, attic]);
  });

  it.each(['hall', 7])('[09 §3.13] a value that is in the list is there once: %j', (value) => {
    expect(refOptions(LISTED, value)).toEqual([hall, attic]);
  });

  it.each([
    ['gone', 'gone'],
    [8, '8'],
    // a number is not its text
    ['7', '7'],
  ])('[34-04-04 §4.2] a value that is not in the list stays shown, marked: %j', (value, label) => {
    const options = refOptions(LISTED, value);

    expect(options.filter((it) => !it.isMissing)).toEqual([hall, attic]);
    expect(options.filter((it) => it.isMissing)).toMatchObject([{ value, label }]);
  });

  const unanswered: readonly (readonly [when: string, answer: RefAnswer | undefined])[] = [
    ['before the answer', undefined],
    ['after a failure', { ok: false, reason: 'timeout' }],
  ];
  it.each(unanswered)('[09 §3.13] %s the value stays, and is not marked', (_when, answer) => {
    expect(refOptions(answer, 'hall')).toMatchObject([
      { value: 'hall', label: 'hall', isMissing: false },
    ]);
    expect(refOptions(answer, undefined)).toEqual([]);
  });
});
