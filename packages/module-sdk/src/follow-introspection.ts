import type { IntrospectionSource } from './introspection-source.js';
import type { IntrospectAnswer } from './introspection.js';

/**
 * Follows a driver's table (05 §6): a `full` first, then each `change`, and a `full` again
 * after a restart or a gap too old to merge. Returns the function that unsubscribes.
 */
export function followIntrospection(
  source: IntrospectionSource,
  onAnswer: (a: IntrospectAnswer) => void,
): () => void {
  throw new Error('NotImplemented', { cause: [source, onAnswer] });
}
