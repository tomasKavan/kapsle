import type { DutName } from './dut-name.js';
import type { Name } from './name.js';

/** A part of the rig that does not answer. `reason` is one line, without the name of the part. */
export type PartFault =
  | { readonly kind: 'host'; readonly part: Name; readonly reason: string }
  | { readonly kind: 'dut'; readonly dut: DutName; readonly reason: string };

/** Why a wire did not pass: a part, or the wire itself. */
export type Fault = PartFault | { readonly kind: 'wire'; readonly reason: string };

/** A value, or the fault that prevented it. */
export type Outcome<T, F extends Fault = Fault> =
  { readonly ok: true; readonly value: T } | { readonly ok: false; readonly fault: F };
