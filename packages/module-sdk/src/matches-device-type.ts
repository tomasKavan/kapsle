import type { DeviceType, OptionalEndpointType } from './device.js';
import type { DeviceRef, KindEntry } from './driver-kit-introspection.js';
import type { EndpointType } from './endpoint-types.js';

/** Whether the far device is of `type.kind` and every field of `type` is shape-compatible (09 §5). */
export function matchesDeviceType<
  F extends Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>,
>(ref: DeviceRef, kind: KindEntry, type: DeviceType<F>): boolean {
  throw new Error('NotImplemented', { cause: { ref, kind, type } });
}
