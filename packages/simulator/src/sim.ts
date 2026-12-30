import type { Endpoint } from './endpoint.js';
import type { SimMemory } from './sim-memory.js';
import type { SimUnit } from './sim-unit.js';
import type { SimRequest } from './slave.js';

/** One simulated line; two lines are two sims (simulator/01 §1). */
export interface Sim {
  readonly endpoint: Endpoint;
  /** Throws for an id the sim does not serve. */
  unit(id: number): SimUnit;
  /**
   * Serves a unit from a memory, from the next request on (simulator/01 §1.1). Throws for an id the
   * sim already serves, and for an id (0–255), an address or a value out of range.
   */
  addUnit(id: number, memory: SimMemory): void;
  /** The requests to served units, oldest first. */
  readonly requests: readonly SimRequest[];
  /** Ends the line: connections drop, replies still waiting are never sent. */
  close(): Promise<void>;
}
