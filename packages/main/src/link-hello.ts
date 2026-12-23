import type { ApiId, DriverId, InstanceKind } from '@kapsle/module-sdk';

/** The first frame of every connection: the connecting side names its instance (05 §11). */
export interface LinkHello {
  readonly v: 1;
  readonly instanceId: DriverId | ApiId;
  readonly instanceType: InstanceKind;
}
