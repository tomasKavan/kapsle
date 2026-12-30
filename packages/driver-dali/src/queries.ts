import { Values, type Infer, type ValueType } from '@kapsle/module-sdk';

import { commandAddressByte } from './command-address-byte.js';
import type { DaliAddress, DaliAnswer, DaliFrame } from './frame-model.js';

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

/** A query is sent once; no answer and a garbled one are `unknown`. */
function query<T>(
  t: DaliAddress,
  opcode: number,
  read: (byte: number) => T,
): DaliQuery<T | { unknown: true }> {
  return {
    frame: { addressByte: commandAddressByte(t), dataByte: opcode, sendTwice: false },
    decode: (a) => (a?.value === undefined || a.garbled ? { unknown: true } : read(a.value)),
  };
}

function isSet(byte: number, bit: number): boolean {
  return (byte & (1 << bit)) !== 0;
}

/** The group numbers of the set bits; bit 0 is group `first`. */
function groupsOf(byte: number, first: number): { groups: readonly number[] } {
  const bits = [0, 1, 2, 3, 4, 5, 6, 7];
  return { groups: bits.filter((bit) => isSet(byte, bit)).map((bit) => first + bit) };
}

// The query opcodes and status bits are recalled from IEC 62386-102, not checked against its text
// (18 §5.2).

/** QUERY ACTUAL LEVEL; no answer, a garbled one and 255 are `unknown`. */
export function queryActualLevel(t: DaliAddress): DaliQuery<{ level: number } | { unknown: true }> {
  // 255 is MASK: the gear cannot tell its level (18 §5.2).
  return query<{ level: number } | { unknown: true }>(t, 0xa0, (byte) =>
    byte === 255 ? { unknown: true } : { level: byte },
  );
}

/** QUERY STATUS. */
export function queryStatus(t: DaliAddress): DaliQuery<DaliStatusBits | { unknown: true }> {
  return query(t, 0x90, (byte) => ({
    controlGearFailure: isSet(byte, 0),
    lampFailure: isSet(byte, 1),
    lampPowerOn: isSet(byte, 2),
    limitError: isSet(byte, 3),
    fadeRunning: isSet(byte, 4),
    resetState: isSet(byte, 5),
    missingShortAddress: isSet(byte, 6),
    powerCycleSeen: isSet(byte, 7),
  }));
}

/** QUERY GROUPS 0-7, as group numbers. */
export function queryGroups0to7(
  t: DaliAddress,
): DaliQuery<{ groups: readonly number[] } | { unknown: true }> {
  return query(t, 0xc0, (byte) => groupsOf(byte, 0));
}

/** QUERY GROUPS 8-15, as group numbers 8-15. */
export function queryGroups8to15(
  t: DaliAddress,
): DaliQuery<{ groups: readonly number[] } | { unknown: true }> {
  return query(t, 0xc1, (byte) => groupsOf(byte, 8));
}
