import type { SimUnit } from './sim-unit.js';
import type { Unit } from './unit.js';

/** One request in the log (simulator/01 §1). */
export interface SimRequest {
  readonly unit: number;
  readonly fn: number;
  readonly address: number;
  readonly count: number;
}

/** Where a slave's side of the line goes. */
export interface Wire {
  send(bytes: Uint8Array): void;
  /** The line drops now and comes back after `ms`. */
  drop(ms: number): void;
}

export interface SlaveOptions {
  readonly framing: 'rtu' | 'mbap';
  /** By unit id. */
  readonly units: ReadonlyMap<number, Unit>;
  readonly wire: Wire;
}

/** The units of one line, at frame level: bytes in, bytes out. */
export interface Slave {
  /** Throws for an id the slave does not serve. */
  unit(id: number): SimUnit;
  readonly requests: readonly SimRequest[];
  /** Takes one whole request frame. The reply, if any, goes to the wire. */
  receive(frame: Uint8Array): void;
  /** Drops the replies still waiting. */
  close(): void;
}

export function createSlave(options: SlaveOptions): Slave {
  throw new Error('NotImplemented', { cause: options });
}
