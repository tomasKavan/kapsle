import { describe, expect, it } from 'vitest';

import { covers } from './covers.js';

describe('[33 §3.1] covers on plain strings (05 §7)', () => {
  it.each([
    ['DI.*', 'DI.01', true],
    ['DI.*', 'DI.01.debounce', true],
    ['DI.01', 'DI.01.debounce', true],
    ['DI.01', 'DI.010', false],
  ])('[33 §3.1] covers(%s, %s) is %s', (pattern, tail, expected) => {
    expect(covers(pattern, tail)).toBe(expected);
  });

  it.each([
    ['*', 'DI', true],
    ['DI.*.debounce', 'DI.01.debounce', true],
    ['DI.*', 'DI', false],
    ['*.debounce', 'DI.01.debounce', false],
  ])('[33 §3.1] * is one segment: covers(%s, %s) is %s', (pattern, tail, expected) => {
    expect(covers(pattern, tail)).toBe(expected);
  });

  it.each([
    ['*', '$health'],
    ['DI.*', 'DI.$hidden'],
    ['*.01', '$hidden.01'],
  ])('[33 §3.1] the * in %s never matches the $ segment of %s', (pattern, tail) => {
    expect(covers(pattern, tail)).toBe(false);
  });

  it.each([
    ['$health', '$health'],
    ['$getCallProgress.*', '$getCallProgress.c-1'],
  ])('[33 §3.1] a literal $ covers itself: %s covers %s', (pattern, tail) => {
    expect(covers(pattern, tail)).toBe(true);
  });
});
