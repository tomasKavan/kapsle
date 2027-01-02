import { resolveText } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { livenessLook, type Liveness } from './liveness-look.js';

const STATES: readonly Liveness[] = ['live', 'stale', 'unreachable', 'never-read'];

describe('livenessLook', () => {
  it.each([
    ['live', 'primary'],
    ['stale', 'warning'],
    ['unreachable', 'error'],
    ['never-read', 'neutral'],
  ] as const)('[34-02-02 §3.2] the dot of `%s` is `%s`', (state, tone) => {
    expect(livenessLook(state).tone).toBe(tone);
  });

  it('[34-02-02 §9.2] each state has its own look and its own words', () => {
    const looks = STATES.map((state) => livenessLook(state));

    expect(new Set(looks.map(({ tone, hollow }) => `${tone} ${String(hollow)}`)).size).toBe(4);
    expect(looks.map(({ text }) => resolveText(text, ['en']))).toEqual([
      'live',
      'stale',
      'unreachable',
      'never read',
    ]);
  });

  it('[34-02-02 §9.2] only the dot of a value never read is hollow, as the kit draws it', () => {
    expect(STATES.filter((state) => livenessLook(state).hollow)).toEqual(['never-read']);
  });
});
