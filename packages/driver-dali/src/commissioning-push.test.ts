import type { Value } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import type { DaliFrame } from './frame-model.js';
import { DaliFrames } from './frames.js';
import {
  commission,
  commissioningRig,
  expectRefusal,
  groupsOf,
  type CommissioningBus,
  type SimGear,
} from './testing/commissioning-fixtures.js';
import type { Rig } from './testing/dali-driver-fixtures.js';
import {
  bodyOf,
  getBody,
  groupsHighQuery,
  groupsLowQuery,
  isGroupCommand,
  short,
} from './testing/gear-fixtures.js';

const GEAR = 'bus.0.gear.5';
const G5 = short(5);
const RECORD = { label: 'Hall', fadeTime: 3, fadeRate: 7, groups: [1, 4] };

/** STORE DTR AS a level, a fade time or a fade rate. */
const isStore = ({ addressByte, dataByte, sendTwice }: DaliFrame): boolean =>
  sendTwice && (addressByte & 0x01) === 1 && dataByte >= 0x2a && dataByte <= 0x2f;

/** Direct arc power has the low bit of the address byte clear. */
const isArcPower = ({ addressByte }: DaliFrame): boolean => (addressByte & 0x01) === 0;

const isPush = (frame: DaliFrame): boolean => isStore(frame) || isGroupCommand(frame);

const discover = async (rig: Rig) =>
  bodyOf(await commission(rig, 'discoverNextDevice', { busIndex: 0 }));
const setFive = (rig: Rig) => commission(rig, 'setShortAddress', { busIndex: 0, addr: 5 });

/** A saved gear 5 whose hardware is replaced, after start-up, by an unaddressed one. */
async function replacedRig(groups: readonly number[]) {
  let old: SimGear | undefined;
  const setup = await commissioningRig({
    records: { [GEAR]: RECORD },
    prepare: (b) => {
      old = b.add(1, { shortAddr: 5, groups: RECORD.groups });
    },
  });
  if (old !== undefined) setup.bus.remove(old);
  const gear = setup.bus.add(2, { groups });
  await discover(setup.rig);
  setup.bus.clear();
  return { ...setup, gear };
}

describe('setShortAddress on a saved address', () => {
  it('[18 §12] runs the push of §10.1: the stored values reach the new device', async () => {
    const { rig, bus, gear } = await replacedRig([4, 9]);

    bodyOf(await setFive(rig));
    await rig.settle();

    expect(gear.fadeTime).toBe(3);
    expect(gear.fadeRate).toBe(7);
    expect(groupsOf(gear)).toEqual([1, 4]);
    expect(await getBody(rig, `${GEAR}.groups`)).toEqual([1, 4]);
    expect(bus.frames().filter(isStore)).toEqual([
      DaliFrames.storeDtrAsFadeTime(G5),
      DaliFrames.storeDtrAsFadeRate(G5),
    ]);
  });

  it('[18 §11] `groups` are the difference from the real groups, read again', async () => {
    const { rig, bus } = await replacedRig([4, 9]);

    bodyOf(await setFive(rig));
    await rig.settle();

    expect(bus.frames()).toEqual(expect.arrayContaining([groupsLowQuery(5), groupsHighQuery(5)]));
    const commands = bus.frames().filter(isGroupCommand);
    expect(commands).toHaveLength(2);
    expect(commands).toEqual(
      expect.arrayContaining([DaliFrames.addToGroup(G5, 1), DaliFrames.removeFromGroup(G5, 9)]),
    );
  });

  it('[18 §10.1] the push sends no level and writes no record', async () => {
    const { rig, bus, kv } = await replacedRig([]);

    bodyOf(await setFive(rig));
    await rig.settle();

    // The push has run.
    expect(bus.frames().filter(isStore)).toHaveLength(2);
    expect(bus.frames().filter(isArcPower)).toEqual([]);
    expect(bus.frames()).not.toContainEqual(DaliFrames.off(G5));
    expect([...kv.data]).toEqual([[GEAR, RECORD]]);
  });
});

describe('no push', () => {
  const noPush = (bus: CommissioningBus, other: CommissioningBus): void => {
    expect(bus.frames().filter(isPush)).toEqual([]);
    expect(other.frames().filter(isPush)).toEqual([]);
  };

  it.each<{ name: string; records: Record<string, Value> }>([
    { name: 'an unsaved address', records: { 'bus.0.gear.6': RECORD } },
    { name: 'an address saved on another bus', records: { 'bus.1.gear.5': RECORD } },
  ])('[18 §11] none for $name', async ({ records }) => {
    const { rig, bus, other } = await commissioningRig({
      records,
      prepare: (b) => {
        b.add(1);
      },
    });
    await discover(rig);
    bus.clear();
    other.clear();

    bodyOf(await setFive(rig));
    await rig.settle();

    noPush(bus, other);
  });

  it('[18 §11] none after `verify-failed`', async () => {
    const { rig, bus, other, gear } = await replacedRig([]);
    gear.ignoresProgram = true;

    expectRefusal(await setFive(rig), 'verify-failed');
    await rig.settle();

    noPush(bus, other);
  });
});
