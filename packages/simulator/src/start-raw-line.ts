import type { RawLine } from './raw-line.js';

/**
 * Starts a raw line (simulator/01 §6). Endpoints, and the need for `socat`, are as for `startSim`
 * (simulator/01 §2).
 */
export function startRawLine(opts: { readonly transport: 'tcp' | 'serial' }): Promise<RawLine> {
  return Promise.reject(new Error(`NotImplemented: startRawLine over ${opts.transport}`));
}
