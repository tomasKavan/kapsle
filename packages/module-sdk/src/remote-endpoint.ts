import type { Address } from './address.js';
import type { CallOutcome } from './call-outcome.js';
import type { Deadline } from './deadline.js';
import type { ChannelType, EndpointType, MethodType, ReadingType } from './endpoint-types.js';

/**
 * Another driver's `reading` (09 §3.11). `get` rejects with a `ResponseError` on a failed
 * response, and with the codec's error on a body it refuses.
 */
export interface RemoteReading<T> {
  readonly address: Address;
  get(deadline?: Deadline): Promise<T>;
  /** Passes on the events of `address` only. Returns the function that unsubscribes. */
  subscribe(onChange: (value: T) => void): () => void;
}

/** Another driver's `channel`; `set` rejects as `get` does (09 §3.11). */
export interface RemoteChannel<T, TSet = T> extends RemoteReading<T> {
  set(value: TSet, deadline?: Deadline): Promise<TSet>;
}

/**
 * Another driver's `method` (09 §3.11). `call` resolves with `domain-error`, `unreachable` and
 * `timeout`, and rejects with the `ResponseError` of any other kind.
 */
export interface RemoteMethod<R, A = void, E extends string = never> {
  readonly address: Address;
  call(args: A, deadline?: Deadline): Promise<CallOutcome<R, E>>;
}

/** The handle that fits the shape of `E` (09 §3.11). */
export type RemoteEndpoint<E extends EndpointType<unknown, unknown, string>> =
  E extends ReadingType<infer T>
    ? RemoteReading<T>
    : E extends ChannelType<infer T, infer TSet, string>
      ? RemoteChannel<T, TSet>
      : E extends MethodType<infer R, infer A, infer Err>
        ? RemoteMethod<R, A, Err>
        : never;
