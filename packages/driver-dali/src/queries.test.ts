// Query opcodes and status bits are recalled from IEC 62386-102, not checked against its text
// (18 §5.2).
import { describe, expect, it } from 'vitest';

import {
  DaliBusTransactionCodec,
  queryActualLevel,
  queryGroups0to7,
  queryGroups8to15,
  queryStatus,
  type DaliAddress,
  type DaliAnswer,
  type DaliBusTransaction,
} from './index.js';

const target: DaliAddress = { kind: 'short', address: 5 };
const value = (v: number): DaliAnswer => ({ garbled: false, value: v });
const garbled: DaliAnswer = { garbled: true };
const unknown = { unknown: true };

const QUERIES = [
  ['queryStatus', queryStatus, 0x90],
  ['queryActualLevel', queryActualLevel, 0xa0],
  ['queryGroups0to7', queryGroups0to7, 0xc0],
  ['queryGroups8to15', queryGroups8to15, 0xc1],
] as const;

const BITS = [
  'controlGearFailure',
  'lampFailure',
  'lampPowerOn',
  'limitError',
  'fadeRunning',
  'resetState',
  'missingShortAddress',
  'powerCycleSeen',
] as const;

const status = (set: (bit: number) => boolean) =>
  Object.fromEntries(BITS.map((name, bit) => [name, set(bit)]));

describe('driver-dali: queries', () => {
  it.each(QUERIES)('[18 §5.2] %s builds its frame, sent once', (_name, query, opcode) => {
    const targets: readonly (readonly [DaliAddress, number])[] = [
      [target, 0x0b],
      [{ kind: 'group', group: 15 }, 0x9f],
      [{ kind: 'broadcast' }, 0xff],
    ];
    for (const [t, addressByte] of targets) {
      expect(query(t).frame).toEqual({ addressByte, dataByte: opcode, sendTwice: false });
    }
  });

  it.each(QUERIES)('[18 §5.2] %s: no answer and a garbled one are unknown', (_name, query) => {
    expect(query(target).decode(undefined)).toEqual(unknown);
    expect(query(target).decode(garbled)).toEqual(unknown);
  });

  it('[18 §12] no backward, garbled and value are three different results', () => {
    const answers = [undefined, garbled, value(0)].map((backward) => {
      const transaction: DaliBusTransaction = {
        forward: queryActualLevel(target).frame,
        ...(backward && { backward }),
        origin: 'self',
        observedAt: new Date(0),
      };
      const wire = DaliBusTransactionCodec.codec.encode(transaction);
      return DaliBusTransactionCodec.codec.decode(wire).backward;
    });

    expect(answers).toEqual([undefined, garbled, value(0)]);
    expect(answers.map((a) => queryActualLevel(target).decode(a))).toEqual([
      unknown,
      unknown,
      { level: 0 },
    ]);
  });

  it.each(BITS.map((name, bit) => [name, bit] as const))(
    '[18 §12] status: %s alone is bit %i',
    (_name, bit) => {
      expect(queryStatus(target).decode(value(1 << bit))).toEqual(status((b) => b === bit));
    },
  );

  it.each([
    [0x00, false],
    [0xff, true],
  ])('[18 §5.2] status byte %i: every field is %s', (byte, expected) => {
    expect(queryStatus(target).decode(value(byte))).toEqual(status(() => expected));
  });

  it.each([
    [0, { level: 0 }],
    [254, { level: 254 }],
    [255, unknown],
  ])('[18 §12] actual level %i', (byte, expected) => {
    expect(queryActualLevel(target).decode(value(byte))).toEqual(expected);
  });

  it.each<[number, number[]]>([
    [0x00, []],
    [0x01, [0]],
    [0x80, [7]],
    [0xff, [0, 1, 2, 3, 4, 5, 6, 7]],
  ])('[18 §5.2] groups 0-7: answer %i', (byte, groups) => {
    expect(queryGroups0to7(target).decode(value(byte))).toEqual({ groups });
  });

  it.each<[number, number[]]>([
    [0x00, []],
    [0x01, [8]],
    [0x80, [15]],
    [0xff, [8, 9, 10, 11, 12, 13, 14, 15]],
  ])('[18 §5.2] groups 8-15: answer %i', (byte, groups) => {
    expect(queryGroups8to15(target).decode(value(byte))).toEqual({ groups });
  });

  it('[18 §12] both halves give one array of group numbers', () => {
    const low = queryGroups0to7(target).decode(value(0b00000101));
    const high = queryGroups8to15(target).decode(value(0b00000010));
    expect(low).toEqual({ groups: [0, 2] });
    expect(high).toEqual({ groups: [9] });
    if ('unknown' in low || 'unknown' in high) return;
    expect([...low.groups, ...high.groups]).toEqual([0, 2, 9]);
  });
});
