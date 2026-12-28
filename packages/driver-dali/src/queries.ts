import { Values, type Infer, type ValueType } from '@kapsle/module-sdk';

import type { DaliAddress, DaliAnswer, DaliFrame } from './frame-model.js';
import { notImplemented } from './not-implemented.js';

/** A query and how to read its answer (18 §5.2). */
export interface DaliQuery<T> {
  readonly frame: DaliFrame;
  decode(a: DaliAnswer | undefined): T;
}

/** The answer byte of QUERY STATUS, bit 0 first (18 §5.2). */
export const DaliStatusBitsCodec: ValueType<{
  readonly controlGearFailure: boolean;
  readonly lampFailure: boolean;
  readonly lampPowerOn: boolean;
  /** The last level asked for was outside minLevel–maxLevel. */
  readonly limitError: boolean;
  readonly fadeRunning: boolean;
  /** Every setting has its reset value. */
  readonly resetState: boolean;
  readonly missingShortAddress: boolean;
  /** The gear lost power earlier. */
  readonly powerCycleSeen: boolean;
}> = Values.struct({
  controlGearFailure: Values.bool(),
  lampFailure: Values.bool(),
  lampPowerOn: Values.bool(),
  limitError: Values.bool(),
  fadeRunning: Values.bool(),
  resetState: Values.bool(),
  missingShortAddress: Values.bool(),
  powerCycleSeen: Values.bool(),
});

/** The decoded answer of QUERY STATUS. */
export type DaliStatusBits = Infer<typeof DaliStatusBitsCodec>;

/** QUERY ACTUAL LEVEL; no answer, a garbled one and 255 are `unknown`. */
export function queryActualLevel(t: DaliAddress): DaliQuery<{ level: number } | { unknown: true }> {
  return notImplemented('queryActualLevel', t);
}

/** QUERY STATUS. */
export function queryStatus(t: DaliAddress): DaliQuery<DaliStatusBits | { unknown: true }> {
  return notImplemented('queryStatus', t);
}

/** QUERY GROUPS 0-7, as group numbers. */
export function queryGroups0to7(
  t: DaliAddress,
): DaliQuery<{ groups: readonly number[] } | { unknown: true }> {
  return notImplemented('queryGroups0to7', t);
}

/** QUERY GROUPS 8-15, as group numbers 8-15. */
export function queryGroups8to15(
  t: DaliAddress,
): DaliQuery<{ groups: readonly number[] } | { unknown: true }> {
  return notImplemented('queryGroups8to15', t);
}
