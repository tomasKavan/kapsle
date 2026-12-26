import { describe, expectTypeOf, it } from 'vitest';

import type { ApiId, DriverId, InstanceContext } from './index.js';

describe('InstanceContext: types', () => {
  it('[05 §10] id is a readonly DriverId | ApiId, type a readonly string', () => {
    expectTypeOf<Pick<InstanceContext, 'id' | 'type'>>().toEqualTypeOf<{
      readonly id: DriverId | ApiId;
      readonly type: string;
    }>();
  });

  it('[05 §10] stateDir is a readonly string', () => {
    expectTypeOf<Pick<InstanceContext, 'stateDir'>>().toEqualTypeOf<{
      readonly stateDir: string;
    }>();
  });
});
