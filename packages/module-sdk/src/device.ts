import type { EndpointType } from './endpoint-types.js';
import type { PluginMeta } from './plugin-meta.js';

/** A field a driver may leave unbound (09 §3.4). */
export interface OptionalEndpointType<
  T extends EndpointType<unknown, unknown, string> = EndpointType<unknown, unknown, string>,
> {
  readonly optional: true;
  readonly type: T;
}

/** One tail, several fields, one registered kind (09 §3.4). */
export interface DeviceType<
  Fields extends Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>,
> {
  /** The id of its `device` plugin (04 §5.2). */
  readonly kind: string;
  /** `'@'` answers on the device's own tail; any other key at `<tail>.<key>`. */
  readonly fields: Fields;
  /** Absent: the kind itself is the label. */
  readonly meta?: PluginMeta;
}

/** Throws when a primitive or array `'@'` has sibling fields (09 §3.4). */
export function device<
  F extends Record<string, EndpointType<unknown, unknown, string> | OptionalEndpointType>,
>(kind: string, fields: F, meta?: PluginMeta): DeviceType<F> {
  throw new Error('NotImplemented', { cause: [kind, fields, meta] });
}

/** Marks a field a driver may leave unbound (09 §3.6). */
export function optional<T extends EndpointType<unknown, unknown, string>>(
  type: T,
): OptionalEndpointType<T> {
  throw new Error('NotImplemented', { cause: type });
}
