import type { Tail } from './address.js';
import type { Generation, IntrospectAnswer } from './introspection.js';

/** The `$introspect` and `$unreachable` of one driver, however it is reached (09 §6). */
export interface IntrospectionSource {
  /** `GET $introspect`, `since` as `options.since`. */
  get(since?: Generation): Promise<IntrospectAnswer>;
  /** `SUBSCRIBE $introspect`. Returns the function that unsubscribes. */
  watch(onAnswer: (a: IntrospectAnswer) => void): () => void;
  /**
   * `SUBSCRIBE $unreachable`, each call the whole list; a driver without it answers `[]` once.
   * Returns the function that unsubscribes.
   */
  watchUnreachable(onList: (tails: readonly Tail[]) => void): () => void;
}
