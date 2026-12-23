import type { ResolvedAddress } from './resolved-address.js';

/**
 * The value held at `address` (38 §3.4, §3.5).
 * `words` are the registers of the address, or one 0 | 1 for a coil or a discrete input.
 * Throws when there are fewer words than the encoding needs.
 */
export function decode(address: ResolvedAddress, words: readonly number[]): number | boolean {
  throw new Error(`NotImplemented: decode of ${address.space}, ${String(words.length)} words`);
}
