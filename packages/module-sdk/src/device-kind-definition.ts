import type { DeviceKit } from './device-kit.js';
import { device, optional, type DeviceType, type OptionalEndpointType } from './device.js';
import { channel, method, reading, type EndpointType } from './endpoint-types.js';
import type { KindDefinition } from './kind-definition.js';
import { memberOf } from './member-of.js';
import { polled } from './polled.js';

function hasDeviceShape(
  mod: unknown,
): mod is DeviceType<
  Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>
> {
  const fields = memberOf(mod, 'fields');
  return (
    typeof mod === 'object' &&
    typeof memberOf(mod, 'kind') === 'string' &&
    typeof fields === 'object' &&
    fields !== null
  );
}

/**
 * The guard of the `device` kind, duck-typed (09 §3.6).
 *
 * @throws on a bad shape, or a `kind` other than `id`
 */
export function isDeviceType(
  mod: unknown,
  id: string,
): DeviceType<Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>> {
  if (!hasDeviceShape(mod)) throw new Error(`type "${id}": not a valid DeviceType`);
  if (mod.kind !== id) {
    throw new Error(`type "${id}": exported DeviceType.kind is "${mod.kind}"`);
  }
  return mod;
}

/** The `device` kind (09 §3.6). */
export const deviceKindDefinition: KindDefinition<
  DeviceType<Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>>,
  DeviceKit
> = {
  kind: 'device',
  meta: { label: { en: 'Device type' } },
  guard: isDeviceType,
  metaOf: (t) => t.meta ?? { label: t.kind },
  kit: () => ({ device, reading, channel, method, optional, polled }),
};
