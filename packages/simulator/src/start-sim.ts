import type { Sim } from './sim.js';

/**
 * Starts the units on one line (simulator/01 §1, §2). `tcp` listens on `127.0.0.1`, on a free port.
 * `map` as in simulator/03 §1; `section` is 1 by default.
 */
export function startSim(opts: {
  readonly transport: 'tcp' | 'serial';
  readonly units: readonly {
    readonly id: number;
    readonly map: string;
    readonly section?: number;
  }[];
}): Promise<Sim> {
  return Promise.reject(new Error(`NotImplemented: startSim over ${opts.transport}`));
}
