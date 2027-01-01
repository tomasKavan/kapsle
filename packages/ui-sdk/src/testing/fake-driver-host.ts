import type { DriverId, DriverKitIntrospection } from '@kapsle/module-sdk';
import { shallowRef, type Ref } from 'vue';

import type { DriverHost } from '../driver-host.js';
import { FakeInspectorHost, type FakeInspectorHostOptions } from './fake-inspector-host.js';

/** The world a `FakeDriverHost` starts with. */
export interface FakeDriverHostOptions extends FakeInspectorHostOptions {
  readonly driverId: DriverId;
  readonly introspection: DriverKitIntrospection;
}

/** The fake host of a driver. A test changes the table by setting `introspection.value`. */
export class FakeDriverHost extends FakeInspectorHost implements DriverHost {
  readonly driverId: DriverId;
  readonly introspection: Ref<DriverKitIntrospection>;

  constructor(opts: FakeDriverHostOptions) {
    super(opts);
    this.driverId = opts.driverId;
    this.introspection = shallowRef(opts.introspection);
  }
}
