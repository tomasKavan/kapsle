import { describe, expect, it } from 'vitest';

import { apiId } from './api-id.js';

describe('[05 §2] apiId', () => {
  it('[05 §2] apiId() takes letters, digits, `_` and `-`', () => {
    expect(apiId('ws_2-a')).toBe('ws_2-a');
  });

  it.each(['', 'a:b', 'a.b', 'a b', '$health'])('[05 §2] apiId() rejects "%s"', (value) => {
    expect(() => apiId(value)).toThrow(RangeError);
  });
});
