import type { Name } from './name.js';

/**
 * The I/O of the host: `MC.01`, `IE.01` and `IE.05` (test-rig/02 §2). A relay is named without its
 * contact. A name that is not there and a value out of range reject.
 */
export interface HostIo {
  relay(name: Name, on: boolean): Promise<void>;
  /** `true` when the input is lit. */
  input(name: Name): Promise<boolean>;
  /** In volts, not calibrated. */
  analogIn(name: Name): Promise<number>;
  /** @param volts 0–10 */
  analogOut(name: Name, volts: number): Promise<void>;
}
