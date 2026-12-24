import type { BindOptions, DeviceType, DriverId, Tail } from '@kapsle/module-sdk';
import type { FakeContext, Peer } from '@kapsle/module-sdk/testing';

import type { DeviceFields } from '../device-fields.js';
import type { DriverKit } from '../driver-kit.js';
import type { FixtureDevice } from './fixture-device.js';
import type { Initial } from './initial.js';
import { notImplemented } from './not-implemented.js';

/** A real `driver-kit` driver on a fake context, its devices backed by memory (09 §8.1). */
export class FixtureDriver {
  /** For a consumer: `other.messaging.peer(id, driver.peer)`. */
  readonly peer: Peer;
  /** The real kit, for the tests of `driver-kit` itself. */
  readonly kit: DriverKit;

  constructor(ctx: FakeContext, opts?: { id?: DriverId }) {
    notImplemented(ctx, opts);
  }

  /**
   * A real `bindDevice`. Adds `type` to `ctx.plugins` when its kind is not there. An `optional()`
   * field is bound only when `initial` names it.
   */
  bind<F extends DeviceFields>(
    tail: Tail,
    type: DeviceType<F>,
    initial?: Initial<F>,
    opts?: BindOptions,
  ): FixtureDevice<F> {
    return notImplemented(tail, type, initial, opts);
  }

  unbind(tail: Tail): void {
    notImplemented(tail);
  }

  /** The real `attach()`. */
  attach(): void {
    notImplemented();
  }
}
