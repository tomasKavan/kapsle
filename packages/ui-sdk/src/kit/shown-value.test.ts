import type { Value } from '@kapsle/client';
import { describe, expect, it } from 'vitest';

import { isFlash, shownValue } from './shown-value.js';

const UNKNOWN = { kind: 'unknown', text: '—' };

describe('shownValue', () => {
  it('[34-02-02 §10] a stale value is marked, a fresh one is not', () => {
    const read = { value: 21.4, unit: '°C' };

    expect(shownValue({ ...read, stale: true })).toMatchObject({ text: '21.4', stale: true });
    expect(shownValue({ ...read, stale: false })).toMatchObject({ text: '21.4', stale: false });
    expect(shownValue(read)).toMatchObject({ text: '21.4', stale: false });
  });

  it.each([null, undefined])(
    '[34-02-02 §10] an unknown value is "—", also when it is stale: %s',
    (value) => {
      expect(shownValue({ value })).toEqual(UNKNOWN);
      expect(shownValue({ value, stale: true })).toEqual(UNKNOWN);
    },
  );

  it('[34-02-02 §9.4] an unknown value has no unit', () => {
    expect(shownValue({ value: null, unit: 'V' })).toEqual(UNKNOWN);
  });

  it.each([
    [0, '0'],
    [false, 'false'],
    [true, 'true'],
    ['', ''],
    ['auto', 'auto'],
  ])('[34-02-02 §9.4] %j is a value, shown as "%s"', (value, text) => {
    expect(shownValue({ value })).toMatchObject({ kind: 'known', text });
  });

  it('[34-02-02 §9.4] an object and a list are shown as JSON', () => {
    const values: readonly Value[] = [{ active: true, code: 21 }, [1, 2]];
    for (const value of values) {
      const shown = shownValue({ value });

      expect(shown.kind).toBe('known');
      expect(JSON.parse(shown.text)).toEqual(value);
    }
  });

  it('[34-02-02 §9.4] a known value has its unit, when there is one', () => {
    expect(shownValue({ value: 0, unit: 'V' })).toMatchObject({ text: '0', unit: 'V' });
    expect(shownValue({ value: 0 })).toMatchObject({ text: '0', unit: undefined });
  });
});

/** Two values, the later one last. */
type Change = readonly [before: Value, now: Value];

describe('isFlash', () => {
  const changed: readonly Change[] = [
    [1, 2],
    [0, false],
    [false, true],
    [{ code: 21 }, { code: 22 }],
    [
      [1, 2],
      [2, 1],
    ],
  ];
  it.each(changed)('[34-02-02 §9.4] a changed value flashes: %j to %j', (before, now) => {
    expect(isFlash(before, now)).toBe(true);
  });

  const equal: readonly Change[] = [
    [0, 0],
    ['on', 'on'],
    [
      { code: 21, active: true },
      { active: true, code: 21 },
    ],
    [
      [1, { a: 2 }],
      [1, { a: 2 }],
    ],
  ];
  it.each(equal)('[34-02-02 §9.4] an equal value does not flash: %j to %j', (before, now) => {
    expect(isFlash(before, now)).toBe(false);
  });

  it.each([null, undefined])('[34-02-02 §9.4] the first value does not flash, after %s', (none) => {
    expect(isFlash(none, 0)).toBe(false);
    expect(isFlash(none, none)).toBe(false);
  });

  it.each([null, undefined])('[34-02-02 §9.4] a value that becomes %s does not flash', (none) => {
    expect(isFlash(1, none)).toBe(false);
  });
});
