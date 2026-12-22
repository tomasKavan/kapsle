import type { Tail } from './address.js';
import { notImplemented } from './not-implemented.js';

/**
 * Whether a subscription to `pattern` covers `tail`: the tail itself and everything under it.
 * A `*` segment stands for any one segment, but never one starting with `$` (05 §7).
 */
export function covers(pattern: Tail, tail: Tail): boolean {
  return notImplemented(pattern, tail);
}
