import { describe, expect, it } from 'vitest';

import type { DaliAddress } from './frame-model.js';
import { DaliFrames } from './frames.js';
import {
  answered,
  expectError,
  gearRig,
  getBody,
  groupsHighQuery,
  groupsLowQuery,
  short,
} from './testing/gear-fixtures.js';

const GEAR = 'bus.0.gear.5';
const G5 = short(5);
const BROADCAST: DaliAddress = { kind: 'broadcast' };

describe('the cache of a gear', () => {
  it.each([
    'fadeTime',
    'fadeRate',
    'minLevel',
    'maxLevel',
    'powerOnLevel',
    'systemFailureLevel',
    'status',
  ])('[18 §10] `%s` never confirmed is `unreachable`, not 0', async (field) => {
    const { rig } = await gearRig();

    expectError(await rig.get(`${GEAR}.${field}`), 'unreachable');
  });

  it('[18 §10] a level never confirmed is `unreachable`, not 0', async () => {
    const { rig } = await gearRig();

    expectError(await rig.get(GEAR), 'unreachable');
  });

  it('[18 §12] a successful SET updates `@` with no read-back', async () => {
    const { rig, bus } = await gearRig();
    bus.clear();

    await rig.set(GEAR, { intensity: 100 });
    await rig.settle();

    expect(bus.frames()).toEqual([DaliFrames.dapc(G5, 100)]);
    expect(await getBody(rig, GEAR)).toEqual({ intensity: 100 });
  });

  it('[18 §10] a successful SET emits `@`', async () => {
    const { rig } = await gearRig();

    await rig.set(GEAR, { intensity: 100 });
    await rig.set(GEAR, { intensity: 0 });

    expect(rig.emitted(GEAR)).toEqual([{ intensity: 100 }, { intensity: 0 }]);
  });
});

describe('the traffic tap', () => {
  it.each(['self', 'other', 'unknown'] as const)(
    '[18 §12] a tapped transaction of origin `%s` updates the cache of its gear',
    async (origin) => {
      const { rig, bus } = await gearRig();
      bus.clear();

      bus.tap(DaliFrames.dapc(G5, 120), origin);
      await rig.settle();

      expect(await getBody(rig, GEAR)).toEqual({ intensity: 120 });
      expect(rig.emitted(GEAR)).toEqual([{ intensity: 120 }]);
      expect(bus.frames()).toEqual([]);
    },
  );

  it.each([
    { name: 'DAPC to the gear', frame: DaliFrames.dapc(G5, 77), intensity: 77 },
    { name: 'DAPC broadcast', frame: DaliFrames.dapc(BROADCAST, 77), intensity: 77 },
    { name: 'OFF to the gear', frame: DaliFrames.off(G5), intensity: 0 },
    { name: 'OFF broadcast', frame: DaliFrames.off(BROADCAST), intensity: 0 },
    { name: 'DAPC 0 to the gear', frame: DaliFrames.off(G5, { fade: true }), intensity: 0 },
    { name: 'DAPC 0 broadcast', frame: DaliFrames.off(BROADCAST, { fade: true }), intensity: 0 },
  ])('[18 §10] a tapped $name updates `intensity` and emits', async ({ frame, intensity }) => {
    const { rig, bus } = await gearRig();
    await rig.set(GEAR, { intensity: 200 });

    bus.tap(frame);
    await rig.settle();

    expect(await getBody(rig, GEAR)).toEqual({ intensity });
    expect(rig.emitted(GEAR)).toEqual([{ intensity: 200 }, { intensity }]);
  });

  it('[18 §10] a tapped broadcast updates every saved gear of the bus', async () => {
    const { rig, bus } = await gearRig({ records: { 'bus.0.gear.5': {}, 'bus.0.gear.6': {} } });

    bus.tap(DaliFrames.dapc(BROADCAST, 90));
    await rig.settle();

    expect(await getBody(rig, GEAR)).toEqual({ intensity: 90 });
    expect(await getBody(rig, 'bus.0.gear.6')).toEqual({ intensity: 90 });
  });

  it.each([
    ['fadeTime', 7, DaliFrames.storeDtrAsFadeTime(G5)],
    ['fadeRate', 9, DaliFrames.storeDtrAsFadeRate(G5)],
    ['minLevel', 85, DaliFrames.storeDtrAsMinLevel(G5)],
    ['maxLevel', 230, DaliFrames.storeDtrAsMaxLevel(G5)],
    ['powerOnLevel', 128, DaliFrames.storeDtrAsPowerOnLevel(G5)],
    ['systemFailureLevel', 64, DaliFrames.storeDtrAsSystemFailureLevel(G5)],
  ])('[18 §10] a tapped `setDtr` and store updates `%s`', async (field, value, store) => {
    const { rig, bus } = await gearRig();

    bus.tap(DaliFrames.setDtr(value));
    bus.tap(store);
    await rig.settle();

    expect(await getBody(rig, `${GEAR}.${field}`)).toBe(value);
    expect(rig.emitted(`${GEAR}.${field}`)).toEqual([value]);
  });

  it('[18 §10] a tapped frame for an unsaved address changes nothing', async () => {
    const { rig, bus } = await gearRig();
    bus.clear();

    bus.tap(DaliFrames.dapc(short(6), 120));
    bus.tap(DaliFrames.setDtr(7));
    bus.tap(DaliFrames.storeDtrAsFadeTime(short(6)));
    await rig.settle();

    expectError(await rig.get(GEAR), 'unreachable');
    expectError(await rig.get(`${GEAR}.fadeTime`), 'unreachable');
    expectError(await rig.get('bus.0.gear.6'), 'unknown-address');
    expect(rig.emitted(GEAR)).toEqual([]);
    expect(rig.emitted('bus.0.gear.6')).toEqual([]);
    expect(bus.frames()).toEqual([]);
  });
});

describe('the traffic tap and `groups`', () => {
  // The design gives no order after a tap.
  const sorted = (value: unknown): unknown =>
    Array.isArray(value) ? value.map(Number).toSorted((a, b) => a - b) : value;

  it.each([
    { name: 'ADD to the gear', frame: DaliFrames.addToGroup(G5, 3), groups: [0, 2, 3, 9] },
    { name: 'REMOVE from the gear', frame: DaliFrames.removeFromGroup(G5, 9), groups: [0, 2] },
    { name: 'ADD broadcast', frame: DaliFrames.addToGroup(BROADCAST, 15), groups: [0, 2, 9, 15] },
    { name: 'REMOVE broadcast', frame: DaliFrames.removeFromGroup(BROADCAST, 0), groups: [2, 9] },
  ])('[18 §10] a tapped $name updates known groups and emits', async ({ frame, groups }) => {
    const { rig, bus } = await gearRig({
      prepare: (b) => {
        b.gear(5, [0, 2, 9]);
      },
    });
    bus.clear();

    bus.tap(frame);
    await rig.settle();

    expect(sorted(await getBody(rig, `${GEAR}.groups`))).toEqual(groups);
    expect(sorted(rig.emitted(`${GEAR}.groups`).at(-1))).toEqual(groups);
    expect(bus.frames()).toEqual([]);
  });

  it.each([
    { name: 'neither half answered', low: undefined },
    { name: 'one half answered', low: 0b101 },
  ])('[18 §10] unknown groups stay unknown after a tap: $name', async ({ low }) => {
    const { rig, bus } = await gearRig({
      prepare: (b) => {
        if (low !== undefined) b.answer(groupsLowQuery(5), answered(groupsLowQuery(5), low));
        b.answer(groupsHighQuery(5));
      },
    });

    bus.tap(DaliFrames.addToGroup(G5, 3));
    bus.tap(DaliFrames.removeFromGroup(G5, 3));
    await rig.settle();

    expectError(await rig.get(`${GEAR}.groups`), 'unreachable');
    expect(rig.emitted(`${GEAR}.groups`)).toEqual([]);
  });
});
