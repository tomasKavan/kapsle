import type { Address } from './address.js';
import type { Deadline } from './deadline.js';
import type { OptionalEndpointType } from './device.js';
import type { ChannelType, EndpointType, ReadingType } from './endpoint-types.js';
import type { RemoteEndpoint } from './remote-endpoint.js';

/** The `EndpointType` of a field, `optional()` or not (09 §3.11). */
export type Unwrap<T> =
  T extends OptionalEndpointType<infer U>
    ? U
    : T extends EndpointType<unknown, unknown, string>
      ? T
      : never;

/** What a `GET` of `E` gives; `never` for a method. */
export type GetResult<E extends EndpointType<unknown, unknown, string>> = E extends
  ReadingType<infer T> | ChannelType<infer T, unknown, string>
  ? T
  : never;

/** The keys of `F` that answer `GET`. */
export type GettableKey<
  F extends Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>,
> = { [K in keyof F]: GetResult<Unwrap<F[K]>> extends never ? never : K }[keyof F];

/** Another driver's device, typed against its `DeviceType` (09 §3.11). */
export interface RemoteDevice<
  F extends Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>,
> {
  readonly address: Address;
  readonly fields: { readonly [K in keyof F]: RemoteEndpoint<Unwrap<F[K]>> };
  /** `fields['@'].get()`; not callable when `F` has no `'@'` or `'@'` is a method. */
  readonly get: '@' extends GettableKey<F>
    ? (deadline?: Deadline) => Promise<GetResult<Unwrap<F['@']>>>
    : never;
  /** The named fields in one request (09 §3.7). */
  getFields<K extends GettableKey<F>>(
    keys: readonly K[],
    deadline?: Deadline,
  ): Promise<{ readonly [P in K]: GetResult<Unwrap<F[P]>> }>;
  /** Every field that answers `GET`, in one request. */
  getAll(deadline?: Deadline): Promise<{
    readonly [K in keyof F as K extends GettableKey<F> ? K : never]: GetResult<Unwrap<F[K]>>;
  }>;
}
