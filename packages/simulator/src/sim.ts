import type { Endpoint } from './endpoint.js';
import type { SimUnit } from './sim-unit.js';
import type { SimRequest } from './slave.js';

/** One simulated line; two lines are two sims (simulator/01 §1). */
export interface Sim {
  readonly endpoint: Endpoint;
  /** Throws for an id the sim does not serve. */
  unit(id: number): SimUnit;
  /** The requests to served units, oldest first. */
  readonly requests: readonly SimRequest[];
  /** Ends the line: connections drop, replies still waiting are never sent. */
  close(): Promise<void>;
}
