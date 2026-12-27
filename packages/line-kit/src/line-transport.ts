import type { LineHealth } from './line-health.js';

/** A line that moves bytes: no message boundaries, no correlation (13 §2). */
export interface LineTransport {
  /** Resolves when the first attempt is over, also when it failed; the retries then go on. */
  open(): Promise<void>;
  /** Closes the line and ends the retries. */
  close(): Promise<void>;
  /** Rejects while the line is not open. */
  write(bytes: Uint8Array): Promise<void>;
  /**
   * Serial: discards what was received and not yet given to `onData`. TCP: does nothing.
   * Rejects while the line is not open.
   */
  flush(): Promise<void>;
  /** Every callback gets every chunk received from now on. */
  onData(cb: (bytes: Uint8Array) => void): void;
  health(): LineHealth;
}
