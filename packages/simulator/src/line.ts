import type { Endpoint } from './endpoint.js';

/** One client of a line. */
export interface Connection {
  /** Writes to this client. */
  send(bytes: Uint8Array): void;
  /** The line was dropped or closed: nothing more is to be read. */
  readonly gone: boolean;
}

/** Takes on one client; returns what its bytes go to, as they come. */
export type Accept = (connection: Connection) => (chunk: Buffer) => void;

/** The transport of a simulated line: bytes, and no frames (simulator/01 §2). */
export interface Line {
  /** Brings the line up and says where a client connects. */
  listen(): Promise<Endpoint>;
  /** Writes to every client. */
  send(bytes: Uint8Array): void;
  /** Takes the line down; opening it fails until `restore`. */
  drop(): Promise<void>;
  /** Brings a dropped line back at the same endpoint; does nothing when it is up or closed. */
  restore(): Promise<void>;
  close(): Promise<void>;
}
