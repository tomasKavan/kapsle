import type { DeviceKit } from './device-kit.js';
import type { DeviceType, OptionalEndpointType } from './device.js';
import type { EndpointType } from './endpoint-types.js';
import type { KindDefinition } from './kind-definition.js';

/**
 * The guard of the `device` kind, duck-typed (09 §3.6).
 *
 * @throws on a bad shape, or a `kind` other than `id`
 */
export function isDeviceType(
  mod: unknown,
  id: string,
): DeviceType<Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>> {
  throw new Error('NotImplemented', { cause: [mod, id] });
}

/** The `device` kind (09 §3.6). */
export const deviceKindDefinition: KindDefinition<
  DeviceType<Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>>,
  DeviceKit
> = {
  kind: 'device',
  meta: { label: { en: 'Device type' } },
  guard: isDeviceType,
  metaOf: () => {
    throw new Error('NotImplemented');
  },
  kit: () => {
    throw new Error('NotImplemented');
  },
};
