import type {
  BindHandlers,
  ChannelType,
  MethodType,
  OptionalEndpointType,
  ReadingType,
} from '@kapsle/module-sdk';

import type { DeviceFields } from './device-fields.js';

/** What may answer one field of type `F`. */
export type FieldHandlers<F> =
  F extends OptionalEndpointType<infer T>
    ? FieldHandlers<T>
    : F extends MethodType<infer R, infer A, infer E>
      ? BindHandlers<R, A, E>
      : F extends ChannelType<infer T, infer TSet, infer E>
        ? BindHandlers<T, TSet, E>
        : F extends ReadingType<infer T>
          ? BindHandlers<T, never>
          : never;

/** One entry per field being bound; an `optional()` field left out stays unbound (09 §3.6). */
export type DeviceHandlers<F extends DeviceFields> = {
  readonly [K in keyof F]?: FieldHandlers<F[K]>;
};
