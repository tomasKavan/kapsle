import type { DaliController } from './dali-controller.js';
import type { DutName } from './dut-name.js';
import type { Name } from './name.js';
import type { SelfCheck } from './self-check.js';
import type { Signal } from './signal.js';

/**
 * The wires and the power of the rig (test-rig/02 §2). A call that is refused, and a DUT that does
 * not answer, give a `RigError`; an error of `HostIo` passes through. Before the first `use()`,
 * `ends`, `loops`, `drive` and `read` are refused.
 */
export interface Rig {
  /** Gives power to this DUT only. Resolves once it answers over SSH. */
  use(dut: DutName): Promise<void>;
  /**
   * The ends wired to the host, without loops.
   *
   * @param of an extension of the DUT in use; without it, the DUT itself
   */
  ends(signal: Signal, of?: Name): readonly Name[];
  /** Of the DUT in use, with its extensions. */
  loops(): readonly { readonly from: Name; readonly to: Name }[];
  /** @param value of an analog input, volts */
  drive(input: Name, value: boolean | number): Promise<void>;
  /** An analog output in volts, calibrated. */
  read(output: Name): Promise<boolean | number>;
  /** @param part a name of `cuts` in `rig.yaml` */
  power(part: Name, on: boolean): Promise<void>;
  /** Connects the DALI bus to this controller. */
  dali(controller: DaliController): Promise<void>;
  /**
   * Checks the host, then each DUT after its `use()`, with every wire and loop (test-rig/02 §3). It
   * needs no `kapsle`, and stops a running one. A fault of the rig is in the result and does not
   * reject. Afterwards every output is 0, and the DUT that was checked last is in use.
   */
  selfCheck(): Promise<SelfCheck>;
  /**
   * All relays off, the analog output 0. The cuts of `use()` stay; with no DUT in use everything
   * has power.
   */
  reset(): Promise<void>;
}
