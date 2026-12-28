import { describe, expect, it } from 'vitest';

import { LineLock } from './line-lock.js';

describe('the lock of a line', () => {
  it('[11 §9] a caller that already gave up gets no lock and holds up nobody', async () => {
    const lock = new LineLock();

    expect(await lock.acquire(AbortSignal.abort())).toBeUndefined();

    expect(await lock.acquire(new AbortController().signal)).toBeTypeOf('function');
  });
});
