import { describe, expect, it } from 'vitest';

import type { DaliFrame } from './frame-model.js';
import { DaliFrames } from './frames.js';
import {
  answered,
  bodyOf,
  expectError,
  gearRig,
  getBody,
  groupsHighQuery,
  groupsLowQuery,
  isGroupCommand,
  levelQuery,
  sent,
  short,
  type GearBus,
} from './testing/gear-fixtures.js';

const GEAR = 'bus.0.gear.5';
const G5 = short(5);
const RECORD = { label: 'Hall', fadeTime: 3, fadeRate: 7, groups: [1, 4] };

const same = (a: DaliFrame, b: DaliFrame): boolean =>
  a.addressByte === b.addressByte && a.dataByte === b.dataByte;

/** The value the DTR held each time `store` was sent. */
function stored(bus: GearBus, store: DaliFrame): readonly (number | undefined)[] {
  const values: (number | undefined)[] = [];
  let dtr: number | undefined;
  for (const frame of bus.frames()) {
    if (frame.addressByte === DaliFrames.setDtr(0).addressByte) dtr = frame.dataByte;
    if (same(frame, store)) values.push(dtr);
  }
  return values;
}

/** STORE DTR AS a level, a fade time or a fade rate. */
const isStore = ({ addressByte, dataByte, sendTwice }: DaliFrame): boolean =>
  sendTwice && (addressByte & 0x01) === 1 && dataByte >= 0x2a && dataByte <= 0x2f;

/** Direct arc power has the low bit of the address byte clear. */
const isArcPower = ({ addressByte }: DaliFrame): boolean => (addressByte & 0x01) === 0;

describe('the re-push of stored values', () => {
  it('[18 §10.1] `fadeTime` and `fadeRate` are pushed, then cached', async () => {
    const { rig, bus } = await gearRig({
      records: { [GEAR]: { fadeTime: 3, fadeRate: 7 } },
      prepare: (b) => {
        b.gear(5, []);
      },
    });

    expect(stored(bus, DaliFrames.storeDtrAsFadeTime(G5))).toEqual([3]);
    expect(stored(bus, DaliFrames.storeDtrAsFadeRate(G5))).toEqual([7]);
    expect(await getBody(rig, `${GEAR}.fadeTime`)).toBe(3);
    expect(await getBody(rig, `${GEAR}.fadeRate`)).toBe(7);
  });

  it('[18 §10.1] `setDtr` and its store are one entry', async () => {
    const { bus } = await gearRig({
      records: { [GEAR]: { fadeTime: 3, fadeRate: 7 } },
      prepare: (b) => {
        b.gear(5, []);
      },
    });
    const { sent: all } = bus.controller;

    for (const [value, store] of [
      [3, DaliFrames.storeDtrAsFadeTime(G5)],
      [7, DaliFrames.storeDtrAsFadeRate(G5)],
    ] as const) {
      const at = all.findIndex((s) => same(s.frame, store));
      expect(all[at - 1]).toMatchObject({ frame: DaliFrames.setDtr(value), more: true });
    }
  });

  it.each([
    { name: 'a record with a label only', record: { label: 'Hall' }, stores: [] },
    {
      name: 'a record with `fadeTime` only',
      record: { fadeTime: 3 },
      stores: [DaliFrames.storeDtrAsFadeTime(G5)],
    },
    {
      name: 'a record with `fadeRate` only',
      record: { fadeRate: 7 },
      stores: [DaliFrames.storeDtrAsFadeRate(G5)],
    },
  ])('[18 §12] only stored values are pushed: $name', async ({ record, stores }) => {
    const { bus } = await gearRig({
      records: { [GEAR]: record },
      prepare: (b) => {
        b.gear(5, [2]);
        b.answer(levelQuery(5), answered(levelQuery(5), 100));
      },
    });

    // The levels are read, so start-up has run.
    expect(bus.count(levelQuery(5))).toBe(1);
    expect(bus.frames().filter(isStore)).toEqual(stores);
    expect(bus.frames().filter(isGroupCommand)).toEqual([]);
    expect(bus.groupsOn(5)).toEqual([2]);
  });

  it('[18 §12] no level is ever pushed', async () => {
    const { bus } = await gearRig({
      records: { [GEAR]: RECORD },
      prepare: (b) => {
        b.gear(5, []);
      },
    });

    // Start-up has run: both groups and both fades are pushed.
    expect(bus.frames().filter(isGroupCommand)).toHaveLength(2);
    expect(bus.frames().filter(isStore)).toEqual([
      DaliFrames.storeDtrAsFadeTime(G5),
      DaliFrames.storeDtrAsFadeRate(G5),
    ]);
    expect(bus.frames().filter(isArcPower)).toEqual([]);
    expect(bus.count(DaliFrames.off(G5))).toBe(0);
  });

  it('[18 §12] the gears of each bus go to their own bus', async () => {
    const { bus, other } = await gearRig({
      records: {
        'bus.0.gear.5': { fadeTime: 3, groups: [1] },
        'bus.1.gear.5': { fadeTime: 4, groups: [2] },
      },
      twoBuses: true,
      prepare: (a, b) => {
        a.gear(5, []);
        b.gear(5, []);
      },
    });

    expect(stored(bus, DaliFrames.storeDtrAsFadeTime(G5))).toEqual([3]);
    expect(stored(other, DaliFrames.storeDtrAsFadeTime(G5))).toEqual([4]);
    expect(bus.frames().filter(isGroupCommand)).toEqual([DaliFrames.addToGroup(G5, 1)]);
    expect(other.frames().filter(isGroupCommand)).toEqual([DaliFrames.addToGroup(G5, 2)]);
  });

  it('[18 §11.1] it writes no record', async () => {
    const { bus, kv } = await gearRig({
      records: { [GEAR]: RECORD },
      prepare: (b) => {
        b.gear(5, [9]);
      },
    });

    expect(bus.groupsOn(5)).toEqual([1, 4]);
    expect(kv.calls.filter((c) => !['get', 'has', 'list'].includes(c.method))).toEqual([]);
    expect(kv.data.get(GEAR)).toEqual(RECORD);
  });
});

describe('the groups at start-up', () => {
  it('[18 §10.1] they are read for every saved gear, also with none in its record', async () => {
    const { rig, bus } = await gearRig({
      records: { 'bus.0.gear.5': {}, 'bus.0.gear.6': { label: 'Hall' } },
      prepare: (b) => {
        b.gear(5, [0, 2, 9]);
        b.gear(6, [15]);
      },
    });

    for (const n of [5, 6]) {
      expect(bus.count(groupsLowQuery(n))).toBeGreaterThan(0);
      expect(bus.count(groupsHighQuery(n))).toBeGreaterThan(0);
    }
    expect(await getBody(rig, 'bus.0.gear.5.groups')).toEqual([0, 2, 9]);
    expect(await getBody(rig, 'bus.0.gear.6.groups')).toEqual([15]);
  });

  it.each([
    {
      name: 'some differ',
      record: [1, 4],
      real: [4, 9],
      frames: [DaliFrames.addToGroup(G5, 1), DaliFrames.removeFromGroup(G5, 9)],
    },
    { name: 'none differ', record: [1, 4], real: [1, 4], frames: [] },
    {
      name: 'the stored list is empty',
      record: [],
      real: [3],
      frames: [DaliFrames.removeFromGroup(G5, 3)],
    },
  ])(
    '[18 §10.1] stored `groups` are pushed as the difference: $name',
    async ({ record, real, frames }) => {
      const { rig, bus } = await gearRig({
        records: { [GEAR]: { groups: record } },
        prepare: (b) => {
          b.gear(5, real);
        },
      });

      expect(bus.frames().filter(isGroupCommand)).toHaveLength(frames.length);
      expect(bus.frames().filter(isGroupCommand)).toEqual(expect.arrayContaining(frames));
      const groups = await getBody(rig, `${GEAR}.groups`);
      expect(groups).toHaveLength(record.length);
      expect(groups).toEqual(expect.arrayContaining(record));
    },
  );

  it.each(['silent', 'garbled'])(
    '[18 §10.1] unknown real groups (%s half): no ADD or REMOVE',
    async (half) => {
      const high = groupsHighQuery(5);
      const { rig, bus } = await gearRig({
        records: { [GEAR]: { fadeTime: 3, groups: [1] } },
        prepare: (b) => {
          b.answer(groupsLowQuery(5), answered(groupsLowQuery(5), 0b100));
          b.answer(high, half === 'silent' ? sent(high) : sent(high, { garbled: true }));
        },
      });

      expect(bus.count(high)).toBeGreaterThan(0);
      expect(bus.frames().filter(isGroupCommand)).toEqual([]);
      expect(stored(bus, DaliFrames.storeDtrAsFadeTime(G5))).toEqual([3]);
      expectError(await rig.get(`${GEAR}.groups`), 'unreachable');
    },
  );
});

describe('the levels at start-up', () => {
  it.each([
    { name: 'a gear that is off stays off', level: 0 },
    { name: 'a gear that is on', level: 180 },
  ])('[18 §10.1] they are read back and cached: $name', async ({ level }) => {
    const { rig, bus } = await gearRig({
      records: { [GEAR]: RECORD },
      prepare: (b) => {
        b.gear(5, []);
        b.answer(levelQuery(5), answered(levelQuery(5), level));
      },
    });

    expect(bus.count(levelQuery(5))).toBe(1);
    expect(await getBody(rig, GEAR)).toEqual({ intensity: level });
    expect(rig.emitted(GEAR)).toEqual([{ intensity: level }]);
    expect(bus.frames().filter(isArcPower)).toEqual([]);
    expect(bus.count(DaliFrames.off(G5))).toBe(0);
  });
});

describe('start-up and the queue', () => {
  it('[18 §10.1] every frame of it is `poll` priority', async () => {
    const { bus } = await gearRig({
      records: { [GEAR]: RECORD },
      queue: { depth: 1, priorities: true },
      prepare: (b) => {
        b.gear(5, []);
      },
    });

    expect(bus.count(levelQuery(5))).toBe(1);
    expect(bus.frames().filter(isStore)).toHaveLength(2);
    expect(bus.frames().filter(isGroupCommand)).toHaveLength(2);
    expect(bus.controller.sent.filter((s) => s.priority !== 'poll')).toEqual([]);
  });

  it('[18 §10.1] a client SET goes before what waits', async () => {
    let release = (): void => undefined;
    const { rig, bus } = await gearRig({
      records: { [GEAR]: RECORD },
      prepare: (b) => {
        b.gear(5, []);
        release = b.controller.hold(() => true);
      },
    });

    const set = rig.set(GEAR, { intensity: 100 });
    await rig.settle();
    release();
    bodyOf(await set);
    await rig.settle();

    // One frame was in flight already, with at most the rest of its entry behind it.
    const dapc = bus.frames().findIndex((f) => same(f, DaliFrames.dapc(G5, 100)));
    expect(dapc).toBeGreaterThan(0);
    expect(dapc).toBeLessThanOrEqual(2);
    expect(bus.frames().filter(isStore)).toHaveLength(2);
  });

  it.each([
    { field: 'fadeTime', value: 9, store: DaliFrames.storeDtrAsFadeTime(short(6)) },
    { field: 'fadeRate', value: 11, store: DaliFrames.storeDtrAsFadeRate(short(6)) },
  ])(
    '[18 §12] a SET of `$field` while the re-push waits is not undone',
    async ({ field, value, store }) => {
      let release = (): void => undefined;
      // Two gears: whatever is in flight, the re-push of one of them waits.
      const { rig, bus, kv } = await gearRig({
        records: { 'bus.0.gear.5': RECORD, 'bus.0.gear.6': RECORD },
        prepare: (b) => {
          b.gear(5, []);
          b.gear(6, []);
          release = b.controller.hold(() => true);
        },
      });

      const set = rig.set(`bus.0.gear.6.${field}`, value);
      await rig.settle();
      release();
      bodyOf(await set);
      await rig.settle();

      expect(stored(bus, store).at(-1)).toBe(value);
      expect(await getBody(rig, `bus.0.gear.6.${field}`)).toBe(value);
      expect(kv.data.get('bus.0.gear.6')).toEqual({ ...RECORD, [field]: value });
    },
  );

  it('[18 §12] a SET of `groups` while the re-push waits is not undone', async () => {
    let release = (): void => undefined;
    const { rig, bus, kv } = await gearRig({
      records: { 'bus.0.gear.5': RECORD, 'bus.0.gear.6': RECORD },
      prepare: (b) => {
        b.gear(5, []);
        b.gear(6, []);
        release = b.controller.hold(() => true);
      },
    });

    const set = rig.set('bus.0.gear.6.groups', [2]);
    await rig.settle();
    release();
    bodyOf(await set);
    await rig.settle();

    expect(bus.groupsOn(6)).toEqual([2]);
    expect(await getBody(rig, 'bus.0.gear.6.groups')).toEqual([2]);
    expect(kv.data.get('bus.0.gear.6')).toEqual({ ...RECORD, groups: [2] });
  });

  it('[18 §3.1] 64 saved gears are all re-pushed, and a client SET fits meanwhile', async () => {
    const addresses = Array.from({ length: 64 }, (_, n) => n);
    let release = (): void => undefined;
    const { rig, bus } = await gearRig({
      records: Object.fromEntries(
        addresses.map((n) => [`bus.0.gear.${String(n)}`, { fadeTime: 3, groups: [1] }]),
      ),
      prepare: (b) => {
        for (const n of addresses) b.gear(n, []);
        release = b.controller.hold(() => true);
      },
    });

    const sets = [
      rig.set('bus.0.gear.63', { intensity: 100 }),
      rig.set('bus.0.gear.63.fadeRate', 5),
    ];
    await rig.settle();
    release();
    for (const set of sets) bodyOf(await set);
    await rig.settle();

    for (const n of addresses) {
      expect(bus.count(DaliFrames.storeDtrAsFadeTime(short(n))), `gear ${String(n)}`).toBe(1);
      expect(bus.groupsOn(n), `gear ${String(n)}`).toEqual([1]);
    }
    expect(stored(bus, DaliFrames.storeDtrAsFadeTime(short(63)))).toEqual([3]);
  });
});
