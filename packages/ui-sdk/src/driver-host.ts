import type { DriverId, DriverKitIntrospection } from '@kapsle/module-sdk';
import type { Ref } from 'vue';

import type { InspectorHost } from './inspector-host.js';
import type { PageHost } from './page-host.js';

/** The host of one driver. The Drivers app builds it from its own `AppHost` (34-02-03 §5). */
export interface DriverHost extends InspectorHost {
  readonly driverId: DriverId;
  /** The subscription of the Drivers app, shared (09 §6). */
  readonly introspection: Ref<DriverKitIntrospection>;
  /** Inside `/ui/apps/drivers/<driverId>/`. */
  readonly nav: { to(path: string): void };
  /** Present in a mounted view, not in `background`. */
  readonly page?: PageHost;
}
