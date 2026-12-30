// Opcodes, address bytes and data bytes are recalled from IEC 62386-102, not checked against its
// text: 18 §5 points to the standard and does not list them.
import { describe, expect, it } from 'vitest';

import { DaliFrames, queryStatus, type DaliAddress, type DaliFrame } from './index.js';

const short = (address: number): DaliAddress => ({ kind: 'short', address });
const group = (n: number): DaliAddress => ({ kind: 'group', group: n });
const broadcast: DaliAddress = { kind: 'broadcast' };

/** A target and its address byte in command form; DAPC form is one lower. */
const TARGETS: readonly (readonly [string, DaliAddress, number])[] = [
  ['short 0', short(0), 0x01],
  ['short 63', short(63), 0x7f],
  ['group 0', group(0), 0x81],
  ['group 15', group(15), 0x9f],
  ['broadcast', broadcast, 0xff],
];

const frame = (addressByte: number, dataByte: number, sendTwice = false): DaliFrame => ({
  addressByte,
  dataByte,
  sendTwice,
});

type Addressed = (t: DaliAddress) => DaliFrame;

describe('driver-dali: address byte', () => {
  it.each(TARGETS)('[18 §5] %s: DAPC form and command form', (_name, t, command) => {
    expect(DaliFrames.dapc(t, 100)).toEqual(frame(command - 1, 100));
    expect(DaliFrames.up(t)).toEqual(frame(command, 0x01));
  });
});

describe('driver-dali: DaliFrames', () => {
  it.each([1, 254])('[18 §5.1] dapc level %i', (level) => {
    expect(DaliFrames.dapc(short(5), level)).toEqual(frame(0x0a, level));
  });

  const level: readonly (readonly [string, Addressed, number])[] = [
    ['up', (t) => DaliFrames.up(t), 0x01],
    ['down', (t) => DaliFrames.down(t), 0x02],
    ['stepUp', (t) => DaliFrames.stepUp(t), 0x03],
    ['stepDown', (t) => DaliFrames.stepDown(t), 0x04],
    ['recallMaxLevel', (t) => DaliFrames.recallMaxLevel(t), 0x05],
    ['recallMinLevel', (t) => DaliFrames.recallMinLevel(t), 0x06],
    ['enableDapcSequence', (t) => DaliFrames.enableDapcSequence(t), 0x09],
    ['goToScene 0', (t) => DaliFrames.goToScene(t, 0), 0x10],
    ['goToScene 15', (t) => DaliFrames.goToScene(t, 15), 0x1f],
  ];

  it.each(level)('[18 §5.1] %s', (_name, build, opcode) => {
    for (const [, t, command] of TARGETS) expect(build(t)).toEqual(frame(command, opcode));
  });

  const configuration: readonly (readonly [string, Addressed, number])[] = [
    ['reset', (t) => DaliFrames.reset(t), 0x20],
    ['storeDtrAsMaxLevel', (t) => DaliFrames.storeDtrAsMaxLevel(t), 0x2a],
    ['storeDtrAsMinLevel', (t) => DaliFrames.storeDtrAsMinLevel(t), 0x2b],
    ['storeDtrAsSystemFailureLevel', (t) => DaliFrames.storeDtrAsSystemFailureLevel(t), 0x2c],
    ['storeDtrAsPowerOnLevel', (t) => DaliFrames.storeDtrAsPowerOnLevel(t), 0x2d],
    ['storeDtrAsFadeTime', (t) => DaliFrames.storeDtrAsFadeTime(t), 0x2e],
    ['storeDtrAsFadeRate', (t) => DaliFrames.storeDtrAsFadeRate(t), 0x2f],
    ['storeDtrAsScene 0', (t) => DaliFrames.storeDtrAsScene(t, 0), 0x40],
    ['storeDtrAsScene 15', (t) => DaliFrames.storeDtrAsScene(t, 15), 0x4f],
    ['removeFromScene 0', (t) => DaliFrames.removeFromScene(t, 0), 0x50],
    ['removeFromScene 15', (t) => DaliFrames.removeFromScene(t, 15), 0x5f],
    ['addToGroup 0', (t) => DaliFrames.addToGroup(t, 0), 0x60],
    ['addToGroup 15', (t) => DaliFrames.addToGroup(t, 15), 0x6f],
    ['removeFromGroup 0', (t) => DaliFrames.removeFromGroup(t, 0), 0x70],
    ['removeFromGroup 15', (t) => DaliFrames.removeFromGroup(t, 15), 0x7f],
    ['storeDtrAsShortAddress', (t) => DaliFrames.storeDtrAsShortAddress(t), 0x80],
  ];

  it.each(configuration)('[18 §5.1] %s', (_name, build, opcode) => {
    for (const [, t, command] of TARGETS) expect(build(t)).toEqual(frame(command, opcode, true));
  });

  const special: readonly (readonly [string, () => DaliFrame, DaliFrame])[] = [
    ['setDtr 0', () => DaliFrames.setDtr(0), frame(0xa3, 0x00)],
    ['setDtr 255', () => DaliFrames.setDtr(255), frame(0xa3, 0xff)],
    ['initialise all', () => DaliFrames.initialise('all'), frame(0xa5, 0x00, true)],
    ['initialise unaddressed', () => DaliFrames.initialise('unaddressed'), frame(0xa5, 0xff, true)],
    [
      'initialise short 0',
      () => DaliFrames.initialise({ shortAddress: 0 }),
      frame(0xa5, 0x01, true),
    ],
    [
      'initialise short 63',
      () => DaliFrames.initialise({ shortAddress: 63 }),
      frame(0xa5, 0x7f, true),
    ],
    ['randomise', () => DaliFrames.randomise(), frame(0xa7, 0x00, true)],
    ['compare', () => DaliFrames.compare(), frame(0xa9, 0x00)],
    ['withdraw', () => DaliFrames.withdraw(), frame(0xab, 0x00)],
    ['terminate', () => DaliFrames.terminate(), frame(0xa1, 0x00)],
    ['searchAddrH', () => DaliFrames.searchAddrH(0xff), frame(0xb1, 0xff)],
    ['searchAddrM', () => DaliFrames.searchAddrM(0x5a), frame(0xb3, 0x5a)],
    ['searchAddrL', () => DaliFrames.searchAddrL(0), frame(0xb5, 0x00)],
    ['programShortAddress 0', () => DaliFrames.programShortAddress(0), frame(0xb7, 0x01, true)],
    ['programShortAddress 63', () => DaliFrames.programShortAddress(63), frame(0xb7, 0x7f, true)],
    ['verifyShortAddress 0', () => DaliFrames.verifyShortAddress(0), frame(0xb9, 0x01)],
    ['verifyShortAddress 63', () => DaliFrames.verifyShortAddress(63), frame(0xb9, 0x7f)],
    ['queryShortAddress', () => DaliFrames.queryShortAddress(), frame(0xbb, 0x00)],
  ];

  it.each(special)('[18 §5.1] %s', (_name, build, expected) => {
    expect(build()).toEqual(expected);
  });
});

describe('driver-dali: arguments out of range', () => {
  /** Name, a call with one numeric argument, its lowest and highest value. */
  const ranges: readonly (readonly [string, (n: number) => unknown, number, number])[] = [
    ['short address', (n) => DaliFrames.up(short(n)), 0, 63],
    ['group address', (n) => DaliFrames.up(group(n)), 0, 15],
    ['query address', (n) => queryStatus(short(n)), 0, 63],
    ['dapc level', (n) => DaliFrames.dapc(broadcast, n), 1, 254],
    ['goToScene', (n) => DaliFrames.goToScene(broadcast, n), 0, 15],
    ['storeDtrAsScene', (n) => DaliFrames.storeDtrAsScene(broadcast, n), 0, 15],
    ['removeFromScene', (n) => DaliFrames.removeFromScene(broadcast, n), 0, 15],
    ['addToGroup', (n) => DaliFrames.addToGroup(broadcast, n), 0, 15],
    ['removeFromGroup', (n) => DaliFrames.removeFromGroup(broadcast, n), 0, 15],
    ['setDtr', (n) => DaliFrames.setDtr(n), 0, 255],
    ['searchAddrH', (n) => DaliFrames.searchAddrH(n), 0, 255],
    ['searchAddrM', (n) => DaliFrames.searchAddrM(n), 0, 255],
    ['searchAddrL', (n) => DaliFrames.searchAddrL(n), 0, 255],
    ['initialise', (n) => DaliFrames.initialise({ shortAddress: n }), 0, 63],
    ['programShortAddress', (n) => DaliFrames.programShortAddress(n), 0, 63],
    ['verifyShortAddress', (n) => DaliFrames.verifyShortAddress(n), 0, 63],
  ];

  // The calls in range come first: a constructor that always throws must not pass.
  it.each(ranges)('[18 §5.1] %s out of range throws', (_name, call, min, max) => {
    expect(() => call(min)).not.toThrow();
    expect(() => call(max)).not.toThrow();
    expect(() => call(min - 1)).toThrow();
    expect(() => call(max + 1)).toThrow();
  });
});

describe('driver-dali: off', () => {
  it('[18 §12] off() and off({fade:false}) are opcode 0x00 in command form, not DAPC 0', () => {
    for (const [, t, command] of TARGETS) {
      expect(DaliFrames.off(t)).toEqual(frame(command, 0x00));
      expect(DaliFrames.off(t, {})).toEqual(frame(command, 0x00));
      expect(DaliFrames.off(t, { fade: false })).toEqual(frame(command, 0x00));
    }
  });

  it('[18 §12] off({fade:true}) is DAPC value 0x00, not opcode 0x00', () => {
    for (const [, t, command] of TARGETS) {
      expect(DaliFrames.off(t, { fade: true })).toEqual(frame(command - 1, 0x00));
    }
  });
});

describe('driver-dali: sendTwice', () => {
  const t = short(1);
  const every: Record<keyof typeof DaliFrames, readonly [() => DaliFrame, boolean]> = {
    dapc: [() => DaliFrames.dapc(t, 1), false],
    off: [() => DaliFrames.off(t), false],
    up: [() => DaliFrames.up(t), false],
    down: [() => DaliFrames.down(t), false],
    stepUp: [() => DaliFrames.stepUp(t), false],
    stepDown: [() => DaliFrames.stepDown(t), false],
    recallMaxLevel: [() => DaliFrames.recallMaxLevel(t), false],
    recallMinLevel: [() => DaliFrames.recallMinLevel(t), false],
    enableDapcSequence: [() => DaliFrames.enableDapcSequence(t), false],
    goToScene: [() => DaliFrames.goToScene(t, 0), false],
    reset: [() => DaliFrames.reset(t), true],
    storeDtrAsFadeTime: [() => DaliFrames.storeDtrAsFadeTime(t), true],
    storeDtrAsFadeRate: [() => DaliFrames.storeDtrAsFadeRate(t), true],
    storeDtrAsMinLevel: [() => DaliFrames.storeDtrAsMinLevel(t), true],
    storeDtrAsMaxLevel: [() => DaliFrames.storeDtrAsMaxLevel(t), true],
    storeDtrAsPowerOnLevel: [() => DaliFrames.storeDtrAsPowerOnLevel(t), true],
    storeDtrAsSystemFailureLevel: [() => DaliFrames.storeDtrAsSystemFailureLevel(t), true],
    storeDtrAsShortAddress: [() => DaliFrames.storeDtrAsShortAddress(t), true],
    storeDtrAsScene: [() => DaliFrames.storeDtrAsScene(t, 0), true],
    removeFromScene: [() => DaliFrames.removeFromScene(t, 0), true],
    addToGroup: [() => DaliFrames.addToGroup(t, 0), true],
    removeFromGroup: [() => DaliFrames.removeFromGroup(t, 0), true],
    setDtr: [() => DaliFrames.setDtr(0), false],
    initialise: [() => DaliFrames.initialise('all'), true],
    randomise: [() => DaliFrames.randomise(), true],
    compare: [() => DaliFrames.compare(), false],
    withdraw: [() => DaliFrames.withdraw(), false],
    terminate: [() => DaliFrames.terminate(), false],
    searchAddrH: [() => DaliFrames.searchAddrH(0), false],
    searchAddrM: [() => DaliFrames.searchAddrM(0), false],
    searchAddrL: [() => DaliFrames.searchAddrL(0), false],
    programShortAddress: [() => DaliFrames.programShortAddress(0), true],
    verifyShortAddress: [() => DaliFrames.verifyShortAddress(0), false],
    queryShortAddress: [() => DaliFrames.queryShortAddress(), false],
  };

  it.each(Object.entries(every))('[18 §12] %s: sendTwice', (_name, [build, sendTwice]) => {
    expect(build().sendTwice).toBe(sendTwice);
  });
});
