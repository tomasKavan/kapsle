import type { DeviceKit } from './device-kit.js';
import type { DeviceType, OptionalEndpointType } from './device.js';
import type { EndpointType } from './endpoint-types.js';
import type { Plugin } from './plugin.js';

/** The factory of a `device` plugin (04 §5.1a). */
export type DevicePlugin<
  F extends Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>,
> = Plugin<DeviceType<F>, DeviceKit>;
