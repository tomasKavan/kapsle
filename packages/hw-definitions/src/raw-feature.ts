import type { Value } from '@kapsle/module-sdk';

/**
 * A feature as written in the file (38 §3.3). Its other keys are checked against the `DeviceType`
 * later. An intersection, so it compiles without `exactOptionalPropertyTypes` (basics/01 §3.1).
 */
export type RawFeature = Readonly<Record<string, Value>> & {
  /** A `device` plugin, `<namespace>.<name>`. */
  readonly kind: string;
  readonly count: number;
  /** An id from the definition's `groups`. */
  readonly group?: string;
  readonly label?: string;
  /** One per channel. */
  readonly labels?: readonly string[];
};
