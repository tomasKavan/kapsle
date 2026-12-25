import {
  isDeviceType,
  type BindOptions,
  type DeviceType,
  type DriverId,
  type Tail,
} from '@kapsle/module-sdk';
import type { FakeContext, Peer } from '@kapsle/module-sdk/testing';

import { createDriverKit } from '../create-driver-kit.js';
import type { DeviceFields } from '../device-fields.js';
import type { DriverKit } from '../driver-kit.js';
import type { FixtureDevice } from './fixture-device.js';
import type { Initial } from './initial.js';
import { MemoryDevice } from './memory-device.js';

/** A real `driver-kit` driver on a fake context, its devices backed by memory (09 §8.1). */
export class FixtureDriver {
  /** For a consumer: `other.messaging.peer(id, driver.peer)`. */
  readonly peer: Peer;
  /** The real kit, for the tests of `driver-kit` itself. */
  readonly kit: DriverKit;
  readonly #ctx: FakeContext;

  constructor(ctx: FakeContext, opts?: { id?: DriverId }) {
    // A consumer names the driver when it links the peer, so nothing here needs `opts.id`.
    // eslint-disable-next-line @typescript-eslint/no-meaningless-void-operator -- the signature of 09 §8.1
    void opts;
    this.#ctx = ctx;
    this.kit = createDriverKit(ctx);
    this.peer = {
      onRequest: (req) => ctx.messaging.request(req),
      onEmit: ctx.messaging.onEmit,
      expand: ctx.messaging.expand,
    };
  }

  /**
   * A real `bindDevice`. Adds `type` to `ctx.plugins` when its kind is not there. An `optional()`
   * field is bound only when `initial` names it.
   */
  bind<F extends DeviceFields>(
    tail: Tail,
    type: DeviceType<F>,
    initial: Initial<F> = {},
    opts?: BindOptions,
  ): FixtureDevice<F> {
    isDeviceType(type, type.kind);
    const { plugins } = this.#ctx;
    if (!plugins.has('device', type.kind)) plugins.add('device', type.kind, type);
    const source = new MemoryDevice<F>((reachable) => {
      this.kit.setReachable([tail], reachable);
    });
    const given = new Map(Object.entries(initial));
    const handlers = Object.entries(type.fields).flatMap(([key, field]) => {
      if ('optional' in field && !given.has(key)) return [];
      const endpoint = 'optional' in field ? field.type : field;
      return [[key, source.handlers(key, endpoint, given.get(key))] as const];
    });
    const bound = this.kit.bindDevice<DeviceFields>(tail, type, Object.fromEntries(handlers), opts);
    source.connect(bound.fields);
    return source;
  }

  /** The real `unbindDevice`. */
  unbind(tail: Tail): void {
    this.kit.unbindDevice(tail);
  }

  /** The real `attach()`. */
  attach(): void {
    this.kit.attach();
  }
}
