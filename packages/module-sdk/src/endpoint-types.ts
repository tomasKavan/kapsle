import type { ValueSchema } from '@kapsle/client';

import type { Codec } from './codec.js';
import type { ValueType } from './value-type.js';

/** Ordered: each includes the ones before (09 §3.2). */
export type Privilege = 'view' | 'operate' | 'manage' | 'administer';

/** A value that is read, and subscribed to when `subscribe` (09 §3.1). */
export interface ReadingType<T> {
  readonly shape: 'reading';
  readonly subscribe: boolean;
  readonly codec: Codec<T>;
  readonly schema: ValueSchema;
  /** An api enforces these, never the driver (09 §3.2). */
  readonly access?: {
    readonly read?: Privilege;
    readonly inClients?: 'allowed' | 'forbidden';
  };
}

/** A value that is read and written (09 §3.1). */
export interface ChannelType<T, TSet = T, E extends string = never> {
  readonly shape: 'channel';
  readonly subscribe: boolean;
  readonly codec: Codec<T>;
  readonly schema: ValueSchema;
  /** Only when SET's payload differs from `T`. */
  readonly setCodec?: Codec<TSet>;
  /** Present iff `setCodec` is. */
  readonly setSchema?: ValueSchema;
  /** An api enforces these, never the driver (09 §3.2). */
  readonly access?: {
    readonly read?: Privilege;
    readonly write?: Privilege;
    readonly proof?: true;
    readonly inClients?: 'allowed' | 'forbidden';
  };
  /** The named refusals a SET may answer. */
  readonly errorKinds?: readonly E[];
}

/** Something that is called (09 §3.1). */
export interface MethodType<R, A = void, E extends string = never> {
  readonly shape: 'method';
  readonly effect: 'none' | 'mutates';
  readonly resultCodec: Codec<R>;
  readonly resultSchema: ValueSchema;
  /** Omitted: no payload. */
  readonly argsCodec?: Codec<A>;
  /** Present iff `argsCodec` is. */
  readonly argsSchema?: ValueSchema;
  /** An api enforces these, never the driver (09 §3.2). */
  readonly access?: {
    readonly call?: Privilege;
    readonly proof?: true;
    readonly inClients?: 'allowed' | 'forbidden';
  };
  /** The domain errors a call may answer. */
  readonly errorKinds?: readonly E[];
}

/** The three shapes, told apart by `shape` (09 §3.1). */
export type EndpointType<T = unknown, TSet = T, E extends string = never> =
  ReadingType<T> | ChannelType<T, TSet, E> | MethodType<T, TSet, E>;

/** A `reading` of `codec`; `subscribe` is false by default (09 §3.3). */
export function reading<T>(
  codec: ValueType<T>,
  opts?: { subscribe?: boolean; access?: ReadingType<T>['access'] },
): ReadingType<T> {
  return {
    shape: 'reading',
    subscribe: opts?.subscribe ?? false,
    codec: codec.codec,
    schema: codec.schema,
    ...(opts?.access === undefined ? {} : { access: opts.access }),
  };
}

/** A `channel` of `codec`; `set` is SET's own value type, if it differs (09 §3.3). */
export function channel<T, TSet = T>(
  codec: ValueType<T>,
  opts?: { subscribe?: boolean; set?: ValueType<TSet>; access?: ChannelType<T, TSet>['access'] },
): NoInfer<ChannelType<T, TSet>> {
  return {
    shape: 'channel',
    subscribe: opts?.subscribe ?? false,
    codec: codec.codec,
    schema: codec.schema,
    ...(opts?.set === undefined ? {} : { setCodec: opts.set.codec, setSchema: opts.set.schema }),
    ...(opts?.access === undefined ? {} : { access: opts.access }),
  };
}

/** A `method` answering `result`; without `args` it takes no payload (09 §3.3). */
export function method<R, A = void, E extends string = never>(
  effect: 'none' | 'mutates',
  result: ValueType<R>,
  args?: ValueType<A>,
  opts?: { errorKinds?: readonly E[]; access?: MethodType<R, A, E>['access'] },
): NoInfer<MethodType<R, A, E>> {
  return {
    shape: 'method',
    effect,
    resultCodec: result.codec,
    resultSchema: result.schema,
    ...(args === undefined ? {} : { argsCodec: args.codec, argsSchema: args.schema }),
    ...(opts?.errorKinds === undefined ? {} : { errorKinds: opts.errorKinds }),
    ...(opts?.access === undefined ? {} : { access: opts.access }),
  };
}
