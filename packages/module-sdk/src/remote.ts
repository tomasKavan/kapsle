import type { Address } from './address.js';
import type { DeviceType, OptionalEndpointType } from './device.js';
import type { EndpointType } from './endpoint-types.js';
import type { InstanceContext } from './instance-context.js';
import type { RemoteDevice } from './remote-device.js';
import type { RemoteEndpoint } from './remote-endpoint.js';

/** A handle to `address`, decoded through the codecs of `field` (09 §3.11). */
export function remote<E extends EndpointType<unknown, unknown, string>>(
  ctx: InstanceContext,
  address: Address,
  field: E,
): RemoteEndpoint<E> {
  throw new Error('NotImplemented', { cause: [ctx, address, field] });
}

/** A handle to the device at `address`; `'@'` is the address itself (09 §3.11). */
export function remoteDevice<
  F extends Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>,
>(ctx: InstanceContext, address: Address, type: DeviceType<F>): RemoteDevice<F> {
  throw new Error('NotImplemented', { cause: [ctx, address, type] });
}
