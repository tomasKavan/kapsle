import type { Tail } from './address.js';

/**
 * Whether a subscription to `pattern` covers `tail`: the tail itself and everything under it.
 * A `*` segment stands for any one segment, but never one starting with `$` (05 §7).
 */
export function covers(pattern: Tail, tail: Tail): boolean {
  const segments = tail.split('.');
  return pattern.split('.').every((wanted, i) => {
    const segment = segments[i];
    if (segment === undefined) return false;
    return wanted === '*' ? !segment.startsWith('$') : wanted === segment;
  });
}
