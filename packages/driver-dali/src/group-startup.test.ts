import { describe, expect, it } from 'vitest';

import type { DaliFrame } from './frame-model.js';
import { DaliFrames } from './frames.js';
import {
  bodyOf,
  expectError,
  gearRig,
  getBody,
  short,
  type GearBus,
} from './testing/gear-fixtures.js';
import { G2, GROUP, same, stored } from './testing/group-fixtures.js';

const G3 = { kind: 'group', group: 3 } as const;
const G5 = short(5);

/** A frame with the address byte of a command to a group. */
const toGroup = ({ addressByte }: DaliFrame): boolean =>
  Array.from({ length: 16 }, (_, group) => DaliFrames.off({ kind: 'group', group })).some(
    (off) => off.addressByte === addressByte,
  );

/** Queries have opcodes from 0x90 on and are sent once. */
const isQuery = ({ addressByte, dataByte, sendTwice }: DaliFrame): boolean =>
  !sendTwice && (addressByte & 0x01) === 1 && dataByte >= 0x90 && dataByte <= 0xc4;

/** STORE DTR AS a level, a fade time or a fade rate. */
const isStore = ({ addressByte, dataByte, sendTwice }: DaliFrame): boolean =>
  sendTwice && (addressByte & 0x01) === 1 && dataByte >= 0x2a && dataByte <= 0x2f;

const inGroup2 = (bus: GearBus) => {
  bus.gear(5, [2]);
};

describe('the re-push of a stored group', () => {
  const RECORDS = {
    'bus.0.gear.5': { fadeTime: 3, groups: [2] },
    'bus.0.group.2': { fadeTime: 5, fadeRate: 7 },
    'bus.0.group.3': { fadeTime: 4 },
  };

  it('[18 §12] its stored values go to the group, and no other value', async () => {
    const { bus } = await gearRig({ records: RECORDS, prepare: inGroup2 });

    expect(stored(bus, DaliFrames.storeDtrAsFadeTime(G2))).toEqual([5]);
    expect(stored(bus, DaliFrames.storeDtrAsFadeRate(G2))).toEqual([7]);
    expect(stored(bus, DaliFrames.storeDtrAsFadeTime(G3))).toEqual([4]);
    expect(stored(bus, DaliFrames.storeDtrAsFadeRate(G3))).toEqual([]);
    expect(bus.frames().filter(isStore)).toHaveLength(4);
  });

  it('[18 §12] groups go before gears', async () => {
    const { bus } = await gearRig({ records: RECORDS, prepare: inGroup2 });
    const stores = bus.frames().filter(isStore);

    expect(stores).toHaveLength(4);
    expect(stores.at(-1)).toEqual(DaliFrames.storeDtrAsFadeTime(G5));
  });

  it('[18 §12] never a level', async () => {
    const { bus } = await gearRig({ records: RECORDS, prepare: inGroup2 });

    expect(bus.frames().filter(isStore)).toHaveLength(4);
    expect(bus.frames().filter(({ addressByte }) => (addressByte & 0x01) === 0)).toEqual([]);
    expect(bus.count(DaliFrames.off(G2))).toBe(0);
  });

  it('[18 §10.1] its frames are `poll` priority', async () => {
    const { bus } = await gearRig({
      records: RECORDS,
      queue: { depth: 1, priorities: true },
      prepare: inGroup2,
    });

    expect(bus.frames().filter(isStore)).toHaveLength(4);
    expect(bus.controller.sent.filter((s) => s.priority !== 'poll')).toEqual([]);
  });

  it('[18 §12] each bus gets its own', async () => {
    const { bus, other } = await gearRig({
      records: { 'bus.0.group.2': { fadeTime: 3 }, 'bus.1.group.2': { fadeTime: 4 } },
      twoBuses: true,
    });

    expect(stored(bus, DaliFrames.storeDtrAsFadeTime(G2))).toEqual([3]);
    expect(stored(other, DaliFrames.storeDtrAsFadeTime(G2))).toEqual([4]);
  });
});

describe('a group at start-up', () => {
  it('[18 §12] its level is `unreachable`, and no query goes to a group address', async () => {
    const { rig, bus } = await gearRig({
      records: { 'bus.0.gear.5': {}, 'bus.0.group.2': { fadeTime: 5 } },
      prepare: inGroup2,
    });

    expectError(await rig.get(GROUP), 'unreachable');
    expect(rig.emitted(GROUP)).toEqual([]);
    expect(stored(bus, DaliFrames.storeDtrAsFadeTime(G2))).toEqual([5]);
    expect(bus.frames().filter((f) => isQuery(f) && toGroup(f))).toEqual([]);
  });

  it.each([
    { field: 'fadeTime', value: 9, store: DaliFrames.storeDtrAsFadeTime(G3) },
    { field: 'fadeRate', value: 11, store: DaliFrames.storeDtrAsFadeRate(G3) },
  ])(
    '[18 §12] a SET of `$field` while the re-push waits is not undone',
    async ({ field, value, store }) => {
      const record = { fadeTime: 3, fadeRate: 7 };
      let release = (): void => undefined;
      // Two groups: whatever is in flight, the re-push of the second one waits.
      const { rig, bus, kv } = await gearRig({
        records: { 'bus.0.group.2': record, 'bus.0.group.3': record },
        prepare: (b) => {
          release = b.controller.hold(() => true);
        },
      });

      const set = rig.set(`bus.0.group.3.${field}`, value);
      await rig.settle();
      release();
      bodyOf(await set);
      await rig.settle();

      expect(bus.frames().some((f) => same(f, store))).toBe(true);
      expect(stored(bus, store).at(-1)).toBe(value);
      expect(await getBody(rig, `bus.0.group.3.${field}`)).toBe(value);
      expect(kv.data.get('bus.0.group.3')).toEqual({ ...record, [field]: value });
    },
  );
});
