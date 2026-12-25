import { describe, expect, it } from 'vitest';

import { messageId } from './message-id.js';
import { reservedTails } from './reserved-tails.js';

describe('[05 §3] reserved tails', () => {
  it.each([
    ['introspect', '$introspect'],
    ['subscriptions', '$subscriptions'],
    ['health', '$health'],
    ['refs', '$refs'],
    ['unreachable', '$unreachable'],
  ] as const)('[05 §3] %s is %s', (name, expected) => {
    expect(reservedTails[name]).toBe(expected);
  });

  it('[05 §3] getCallProgress carries the id of the CALL', () => {
    expect(reservedTails.getCallProgress(messageId('c-1'))).toBe('$getCallProgress.c-1');
  });
});
