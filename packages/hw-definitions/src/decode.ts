import { ENCODING_SIZE } from './encoding-size.js';
import type { ResolvedAddress } from './resolved-address.js';

/**
 * The value held at `address` (38 §3.4, §3.5).
 * `words` are the registers of the address, or one 0 | 1 for a coil or a discrete input.
 * Throws when there are fewer words than the encoding needs.
 */
export function decode(address: ResolvedAddress, words: readonly number[]): number | boolean {
  const size = ENCODING_SIZE[address.encoding];
  if (words.length < size) {
    throw new Error(`${address.encoding} needs ${String(size)} words, got ${String(words.length)}`);
  }
  // Little-endian, so that the first register holds the low 16 bits (38 §3.4).
  const view = new DataView(new ArrayBuffer(4));
  words.slice(0, size).forEach((word, i) => {
    view.setUint16(i * 2, word, true);
  });

  let wire: number;
  switch (address.encoding) {
    case 'bool':
      return ((view.getUint16(0, true) >> (address.bitOffset ?? 0)) & 1) === 1;
    case 'uint8':
      wire = view.getUint8(0);
      break;
    case 'uint16':
      wire = view.getUint16(0, true);
      break;
    case 'int16':
      wire = view.getInt16(0, true);
      break;
    case 'uint32':
      wire = view.getUint32(0, true);
      break;
    case 'float32':
      wire = view.getFloat32(0, true);
      break;
  }
  const value = wire * address.scale;
  return address.integer ? Math.round(value) : value;
}
