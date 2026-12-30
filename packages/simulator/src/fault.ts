/** What goes wrong on the line (simulator/01 §5). */
export type FaultKind =
  | 'exception'
  | 'timeout'
  | 'late-response'
  | 'truncated'
  | 'bad-crc'
  | 'wrong-unit'
  | 'garbage'
  | 'disconnect';

/** Which requests a fault hits, and how (simulator/01 §5). */
export interface FaultOpts {
  /** The next matching requests. Default 1. */
  readonly times?: number;
  /** Only requests that touch this address. Default: any. */
  readonly address?: number;
  /** `late-response`: the delay. `disconnect`: how long the line stays down. */
  readonly ms?: number;
  /** `exception`: the Modbus exception code. */
  readonly code?: number;
}
