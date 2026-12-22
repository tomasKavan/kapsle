import { describe, expect, it } from 'vitest';

import { messageId } from './message-id.js';

describe('[05 §2] messageId', () => {
  it('[05 §2] messageId() takes a non-empty string', () => {
    expect(messageId('m-1')).toBe('m-1');
  });

  it('[05 §2] messageId() rejects an empty string', () => {
    expect(() => messageId('')).toThrow(RangeError);
  });
});
