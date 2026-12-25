import type { Value } from '@kapsle/client';
import type { CallOutcome } from '@kapsle/module-sdk';

import type { DeviceFields } from '../device-fields.js';

/** The source behind one device of a `FixtureDriver` (09 §8.1). All values are wire values. */
export interface FixtureDevice<F extends DeviceFields> {
  /** What a `GET` of `field` answers. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the signature of 09 §8.1
  value<K extends keyof F>(field: K): Value;
  /** The world changes: `value` is stored and emitted to subscribers. */
  // eslint-disable-next-line @typescript-eslint/no-unnecessary-type-parameters -- the signature of 09 §8.1
  set<K extends keyof F>(field: K, value: Value): void;
  /** Every `SET` a consumer sent, in order. */
  readonly sets: readonly { readonly field: string; readonly value: Value }[];
  /** Every `CALL`, in order. */
  readonly calls: readonly { readonly field: string; readonly payload: Value }[];
  /** What the next `CALL` of the method `field` answers. */
  callResult(field: string, outcome: CallOutcome<Value, string>): void;
  /**
   * While `on`, which is `true` by default, the device is listed in `$unreachable` and `GET`, `SET`
   * and `CALL` answer `unreachable`.
   */
  unreachable(on?: boolean): void;
}
