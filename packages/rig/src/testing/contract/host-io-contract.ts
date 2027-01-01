import type { HostIo } from '../../host-io.js';
import type { Name } from '../../name.js';

/** A `HostIo` and the boards behind it. At the start all relays are off. */
export interface HostIoHarness {
  readonly io: HostIo;
  /** What the relay does. */
  relayOn(name: Name): boolean | Promise<boolean>;
  /** Puts a signal on a digital input. */
  setInput(name: Name, lit: boolean): void | Promise<void>;
  /** Puts a voltage on an analog input. */
  setAnalogIn(name: Name, volts: number): void | Promise<void>;
  /** The voltage at an analog output. */
  volts(name: Name): number | Promise<number>;
}

/**
 * What every `HostIo` promises (test-rig/02 §2).
 *
 * @param make a new harness for each case
 */
export function hostIoContract(make: () => HostIoHarness | Promise<HostIoHarness>): void {
  throw new Error(`NotImplemented: hostIoContract ${make.name}`);
}
