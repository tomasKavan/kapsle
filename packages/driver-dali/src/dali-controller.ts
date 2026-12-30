import type { CallOutcome } from '@kapsle/module-sdk';

import type { DaliBusExceptionKind } from './dali-bus-exception-kind.js';
import type { DaliBusHealth } from './dali-bus-health.js';
import type { DaliSendOptions } from './dali-send-options.js';
import type { DaliBusTransaction, DaliFrame } from './frame-model.js';

/** One DALI bus behind a controller (18 §3). */
export interface DaliController {
  open(): Promise<void>;
  close(): Promise<void>;
  /** A `sendTwice` frame goes on the bus twice, back to back. */
  send(
    frame: DaliFrame,
    opts?: DaliSendOptions,
  ): Promise<CallOutcome<DaliBusTransaction, DaliBusExceptionKind>>;
  /** The controller's own frame queue; absent means one frame in flight, no priorities. */
  readonly queue?: { readonly depth: number; readonly priorities?: boolean };
  /** Every transaction observed, ours or not. */
  onTraffic(cb: (t: DaliBusTransaction) => void): void;
  health(): DaliBusHealth;
  /** A controller with no spontaneous fault reporting never calls this. */
  onHealth(cb: (h: DaliBusHealth) => void): void;
}
