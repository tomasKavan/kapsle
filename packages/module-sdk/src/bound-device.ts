import type { Tail } from './address.js';
import type { BoundEndpoint } from './bound-endpoint.js';
import type { OptionalEndpointType } from './device.js';
import type { ChannelType, EndpointType, MethodType, ReadingType } from './endpoint-types.js';
import type { GroupId } from './group.js';

/** The handle of a field: it emits the value, for a method the result. */
export type BoundField<F> =
  F extends OptionalEndpointType<infer T>
    ? BoundField<T>
    : F extends MethodType<infer R, unknown, infer E>
      ? BoundEndpoint<R, E>
      : F extends ChannelType<infer T, unknown, infer E>
        ? BoundEndpoint<T, E>
        : F extends ReadingType<infer T>
          ? BoundEndpoint<T>
          : never;

/** One bound device (09 §3.6). */
export interface BoundDevice<
  F extends Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType> = Record<
    string,
    EndpointType
  >,
> {
  readonly tail: Tail;
  /** `DeviceType.kind`. */
  readonly kind: string;
  readonly label?: string;
  readonly group?: GroupId;
  /** Bound fields only: an unbound `optional()` field is absent. */
  readonly fields: { readonly [K in keyof F]?: BoundField<F[K]> };
}
