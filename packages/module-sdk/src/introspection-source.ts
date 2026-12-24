import type { Generation, IntrospectAnswer } from './introspection.js';

/** The `$introspect` of one driver, however it is reached (09 §6). */
export interface IntrospectionSource {
  /** `GET $introspect`, `since` as `options.since`. */
  get(since?: Generation): Promise<IntrospectAnswer>;
  /** `SUBSCRIBE $introspect`. Returns the function that unsubscribes. */
  watch(onAnswer: (a: IntrospectAnswer) => void): () => void;
}
