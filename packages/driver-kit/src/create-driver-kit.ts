import type { InstanceContext } from '@kapsle/module-sdk';

import type { DriverKit } from './driver-kit.js';

/** A `DriverKit` with an empty table, for the driver instance of `ctx`. */
// eslint-disable-next-line @typescript-eslint/no-unused-vars -- stub until the build stage
export function createDriverKit(_ctx: InstanceContext): DriverKit {
  throw new Error('NotImplemented');
}
