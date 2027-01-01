import type { DaliController } from './dali-controller.js';
import type { DutName } from './dut-name.js';
import type { Name } from './name.js';

/** How a DUT is reached, and what loses power together with it. */
export interface DutEntry {
  readonly host: string;
  /** The user of the SSH login. */
  readonly ssh: string;
  /** The port of the WS API. */
  readonly ws: number;
  /** The directory of the kernel's I/O files. */
  readonly sysfs: string;
  readonly parts: readonly Name[];
  /** The serial device of the extensions. */
  readonly line?: string;
}

/** A wire between the host and a DUT. */
export interface Wire {
  readonly from: Name;
  readonly to: Name;
  /** The host reads the opposite of the output. `false` when the file does not say. */
  readonly invert: boolean;
  /** Of an analog wire, in volts. */
  readonly tolerance?: number;
}

/** A wire with both ends on one DUT or its extensions. */
export interface Loop {
  readonly from: Name;
  readonly to: Name;
  /** Of an analog loop, in volts. */
  readonly tolerance?: number;
}

/** Corrects an analog input of the host: `volts × gain + offset`. */
export interface Calibration {
  readonly gain: number;
  readonly offset: number;
}

/** A checked `rig.yaml` (test-rig/02 §1), frozen. */
export interface RigFile {
  readonly duts: Readonly<Record<DutName, DutEntry>>;
  /** Part → the relay contact it is fed through. */
  readonly cuts: Readonly<Record<Name, Name>>;
  /** Controller → the relay contact that gives it the bus. */
  readonly dali: Readonly<Record<DaliController, Name>>;
  readonly wires: readonly Wire[];
  readonly loops: readonly Loop[];
  /** By the analog input of the host. */
  readonly calibration: Readonly<Record<Name, Calibration>>;
}
