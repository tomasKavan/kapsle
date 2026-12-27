import type { Clock } from '@kapsle/module-sdk';

import type { LineTransport } from '../../line-transport.js';

/** A line and its far end. */
export interface LineTransportHarness {
  readonly kind: 'serial' | 'tcp';
  /** Not opened yet. */
  readonly line: LineTransport;
  /** The clock of the line. */
  readonly clock: Clock;
  /** The far end sends; resolves once the bytes have reached the line's end. */
  send(bytes: Uint8Array): Promise<void>;
  /** Resolves with everything the far end has got, once it is at least `count` bytes. */
  received(count: number): Promise<Uint8Array>;
  /** The far end goes; resolves once an open line knows. */
  drop(): Promise<void>;
  /** The far end comes back; resolves once a line that still retries is `open`. */
  restore(): Promise<void>;
  /** While the far end is gone: resolves once one more attempt has failed. */
  retry(): Promise<void>;
  /** Ends the line and the far end. */
  close(): Promise<void>;
}

/**
 * What every `LineTransport` promises (13 §7.1).
 *
 * @param make a new harness for each case
 */
export function lineTransportContract(
  make: () => LineTransportHarness | Promise<LineTransportHarness>,
): void {
  throw new Error(`NotImplemented: lineTransportContract(${make.name})`);
}
