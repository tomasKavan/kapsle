import { describe, expect, it } from 'vitest';

import { statusTone } from './status-tone.js';

describe('statusTone', () => {
  it.each([
    ['running', 'success'],
    ['degraded', 'warning'],
    ['down', 'error'],
    ['unreachable', 'error'],
    ['stale', 'warning'],
    ['missing', 'error'],
    ['disabled', 'neutral'],
    ['staged', 'info'],
  ])('[34-02-02 §10] the status word `%s` has the tone `%s`', (word, tone) => {
    expect(statusTone(word)).toBe(tone);
  });

  // the last two are members of every object
  it.each(['static', 'warming up', '', 'constructor', '__proto__'])(
    '[34-02-02 §8] a word that is not in the list is `neutral`: "%s"',
    (word) => {
      expect(statusTone(word)).toBe('neutral');
    },
  );
});
