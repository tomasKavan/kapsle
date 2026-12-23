import type { Tail } from './address.js';

/** One bound field, the producer side of a link (09 §3.6). */
export interface BoundEndpoint<T, E extends string = never> {
  readonly tail: Tail;
  emit(value: T): void;
  /** Never set: it only carries `E`, so a handler's refusals are typed. */
  readonly __errorKinds?: Readonly<Record<E, true>>;
}
