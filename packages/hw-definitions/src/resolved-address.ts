import type { Encoding } from './encoding.js';
import type { Space } from './space.js';

/** Where one value of one channel is, and how it is held (38 §5). */
export interface ResolvedAddress {
  readonly space: Space;
  /** Of this channel. */
  readonly addr: number;
  /** `bool` for `coil` and `discreteInput`. */
  readonly encoding: Encoding;
  /** The bit of a `bool` in a register, 0–15. */
  readonly bitOffset?: number;
  /** 1 when not written. */
  readonly scale: number;
  /** The schema type is an integer. */
  readonly integer: boolean;
  /** Absent on an address that is only written. */
  readonly blockId?: string;
}
