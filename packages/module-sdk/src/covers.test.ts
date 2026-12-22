import { describe, expect, it } from 'vitest';

import { tail } from './address.js';
import { covers } from './covers.js';

const t = (dotted: string) => tail(...dotted.split('.'));

describe('[05 §13] covers', () => {
  it.each([
    ['DI.*', 'DI.01', true],
    ['DI.*', 'DI.01.debounce', true],
    ['DI.01', 'DI.01.debounce', true],
    ['DI.01', 'DI.010', false],
  ])('[05 §13] covers(%s, %s) is %s', (pattern, subject, expected) => {
    expect(covers(t(pattern), t(subject))).toBe(expected);
  });

  it.each([
    ['*', '$health'],
    ['*', '$getCallProgress.c-1'],
    ['DI.*', 'DI.$hidden'],
    ['*.01', '$hidden.01'],
    ['DI.*.debounce', 'DI.$hidden.debounce'],
  ])('[05 §13] the * in %s never matches the $ segment of %s', (pattern, subject) => {
    expect(covers(t(pattern), t(subject))).toBe(false);
  });

  it.each([
    ['$health', '$health'],
    ['$getCallProgress.*', '$getCallProgress.c-1'],
  ])('[05 §13] %s still covers %s: only * skips $ segments', (pattern, subject) => {
    expect(covers(t(pattern), t(subject))).toBe(true);
  });
});

describe('[05 §7] a * segment stands for exactly one segment', () => {
  it.each([
    ['*', 'DI', true],
    ['*.01', 'DI.01', true],
    ['DI.*.debounce', 'DI.01.debounce', true],
    ['*.*', 'DI.01', true],
    ['DI.*', 'DI', false],
    ['DI.*.debounce', 'DI.debounce', false],
    ['*.debounce', 'DI.01.debounce', false],
    ['*.01', 'DI.02', false],
  ])('[05 §7] covers(%s, %s) is %s', (pattern, subject, expected) => {
    expect(covers(t(pattern), t(subject))).toBe(expected);
  });
});
