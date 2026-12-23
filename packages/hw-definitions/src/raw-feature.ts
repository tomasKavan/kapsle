import type { Value } from '@kapsle/module-sdk';

/** A feature as written in the file (38 §3.3). Its other keys are checked against the `DeviceType` later. */
export interface RawFeature {
  /** A `device` plugin, `<namespace>.<name>`. */
  readonly kind: string;
  readonly count: number;
  /** An id from the definition's `groups`. */
  readonly group?: string;
  readonly label?: string;
  /** One per channel. */
  readonly labels?: readonly string[];
  readonly [field: string]: Value;
}
