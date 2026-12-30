import type { Endpoint } from './endpoint.js';

/** A line that carries bytes and no Modbus (simulator/01 §6). */
export interface RawLine {
  /** Where the code under test connects. */
  readonly endpoint: Endpoint;
  /** Sends bytes to the code under test. */
  send(bytes: Uint8Array): void;
  /** Everything the code under test wrote. */
  readonly received: Uint8Array;
  /** Takes the line down; opening it fails until `restore`. */
  drop(): Promise<void>;
  /** Brings a dropped line back at the same endpoint. */
  restore(): Promise<void>;
  /** Ends the line: clients lose it, and it does not come back. */
  close(): Promise<void>;
}
