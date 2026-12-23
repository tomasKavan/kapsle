import type { Encoding } from './encoding.js';

/** The registers, coils or inputs one value takes (38 §3.4). */
export const ENCODING_SIZE: Readonly<Record<Encoding, number>> = {
  bool: 1,
  uint8: 1,
  uint16: 1,
  int16: 1,
  uint32: 2,
  float32: 2,
};
