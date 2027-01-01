import type { DutName } from './dut-name.js';
import type { Name } from './name.js';

/** One fault of the rig. `text` is one line for a report and names the part. */
export type SelfCheckFailure =
  /** A part of the host. `part`: a relay board, e.g. `IE.05`, or one input or output. */
  | { readonly kind: 'host'; readonly part: Name; readonly text: string }
  /**
   * The DUT does not answer over SSH, or stopped to, or its service `kapsle` cannot be stopped. The
   * rest of its wires is then not checked.
   */
  | { readonly kind: 'dut'; readonly dut: DutName; readonly text: string }
  /** A wire or a loop. `text`: `MC.02.RO.22 → MC.01.DI.02: stays 0`. */
  | {
      readonly kind: 'wire';
      /** As in `rig.yaml`. */
      readonly from: Name;
      readonly to: Name;
      readonly text: string;
    };

/** What the self-check found (test-rig/02 §3). Plain data, so it can be stored as JSON. */
export type SelfCheck =
  { readonly ok: true } | { readonly ok: false; readonly failures: readonly SelfCheckFailure[] };
