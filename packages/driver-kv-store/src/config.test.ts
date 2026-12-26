import { describe, expect, it } from 'vitest';

import { describeStore } from './testing/store-fixtures.js';

describe('declaredResources', () => {
  it('[02 §9] names file:<path>', async () => {
    const descriptor = await describeStore();

    expect(descriptor.declaredResources?.({ path: '/data/a.db' })).toContain('file:/data/a.db');
  });

  it('[02 §9] without a path names the default file of 10 §6', async () => {
    const descriptor = await describeStore();

    expect(descriptor.declaredResources?.(descriptor.config.codec.decode({}))).toContain(
      'file:/var/lib/kapsle/kv/kv.db',
    );
  });
});
