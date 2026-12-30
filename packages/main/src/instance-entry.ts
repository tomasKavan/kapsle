import type { Value } from '@kapsle/module-sdk';

import type { Placement } from './placement.js';

/** A `drivers:` entry, split into `main`'s head and the module's body (02 §7 step 3). */
export interface DriverEntry {
  readonly type: string;
  readonly run: Placement;
  /** `true`: the entry has no `run`, so step 4 may choose another than the default (02 §9). */
  readonly runLeftOut?: boolean;
  /** Unchecked here: the module's own (02 §7 step 4). */
  readonly body: Readonly<Record<string, Value>>;
}

/** An `apis:` entry; `drivers` belongs to its head. */
export interface ApiEntry extends DriverEntry {
  /** As written, `'*'` not expanded; empty when left out. */
  readonly drivers: readonly string[];
}
