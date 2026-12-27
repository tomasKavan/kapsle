import type { DeviceFields, DeviceHandlers } from '@kapsle/driver-kit';
import type { ResolvedFeature } from '@kapsle/hw-definitions';
import type { DeviceType, PluginMeta } from '@kapsle/module-sdk';

import type { WireBindCtx } from './wire-bind-ctx.js';

/**
 * A `modbus-binder` plugin (12 §8): how to talk to the devices of one kind, where the generic walk
 * (12 §7) cannot.
 */
export interface ModbusKindBinder<F extends DeviceFields = DeviceFields> {
  /** Matches `ResolvedFeature.kind` and the plugin's id. */
  readonly kind: string;
  /** Absent: the kind is the label. */
  readonly meta?: PluginMeta;
  bind(ctx: WireBindCtx, feature: ResolvedFeature, deviceType: DeviceType<F>): DeviceHandlers<F>;
}
