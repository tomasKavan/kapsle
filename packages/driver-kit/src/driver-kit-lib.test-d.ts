import type { InstanceContext } from '@kapsle/module-sdk';
import { describe, expectTypeOf, it } from 'vitest';

import { driverKit, type DriverKit, type DriverKitLib } from './index.js';

// Typecheck only: nothing here runs.
describe('driverKit: types', () => {
  it('[09 §2] is a DriverKitLib', () => {
    expectTypeOf(driverKit).toEqualTypeOf<DriverKitLib>();
    expectTypeOf<DriverKitLib['create']>().parameters.toEqualTypeOf<[InstanceContext]>();
    expectTypeOf<DriverKitLib['create']>().returns.toEqualTypeOf<DriverKit>();
  });
});
