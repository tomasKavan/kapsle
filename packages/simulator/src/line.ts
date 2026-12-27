import type { Endpoint } from './endpoint.js';
import type { Wire } from './slave.js';

/** The transport a slave sits on (simulator/01 §2). */
export interface Line {
  readonly wire: Wire;
  /** Brings the line up and says where a client connects. */
  listen(): Promise<Endpoint>;
  close(): Promise<void>;
}

/** Takes one whole request frame; `send` answers where the frame came from. */
export type Receive = (frame: Uint8Array, send: Wire['send']) => void;
