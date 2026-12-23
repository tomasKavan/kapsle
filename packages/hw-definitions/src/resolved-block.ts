import type { Space } from './space.js';

/** One read the scan loop repeats (38 §3.2). */
export interface ResolvedBlock {
  readonly id: string;
  readonly type: Space;
  readonly start: number;
  /** Registers, or bits of a `coil` and `discreteInput` block. */
  readonly count: number;
  /** A name; the driver gives it a period. */
  readonly rate: string;
}
