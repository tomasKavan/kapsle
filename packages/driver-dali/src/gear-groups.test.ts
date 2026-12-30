import { describe, expect, it } from 'vitest';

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
  sent,
  short,
  type GearBus,
} from './testing/gear-fixtures.js';

const GEAR = 'bus.0.gear.5';
const GROUPS = `${GEAR}.groups`;
const G5 = short(5);
const LOW = groupsLowQuery(5);
const HIGH = groupsHighQuery(5);

type Half = 'silent' | 'garbled' | number;

/** What the two halves of the groups query answer. */
const halves = (low: Half, high: Half) => (bus: GearBus) => {
  for (const [query, half] of [
    [LOW, low],
    [HIGH, high],
  ] as const) {
    if (half === 'silent') bus.answer(query);
    else if (half === 'garbled') bus.answer(query, sent(query, { garbled: true }));
    else bus.answer(query, answered(query, half));
  }
};

const UNKNOWN = [
  { name: 'groups 0-7 silent', low: 'silent', high: 0b10 },
  { name: 'groups 8-15 silent', low: 0b101, high: 'silent' },
  { name: 'groups 0-7 garbled', low: 'garbled', high: 0b10 },
  { name: 'groups 8-15 garbled', low: 0b101, high: 'garbled' },
  { name: 'both silent', low: 'silent', high: 'silent' },
] as const;

describe('unknown groups', () => {
  it.each(UNKNOWN)('[18 §5.2] a GET is `unreachable` with $name', async ({ low, high }) => {
    const { rig } = await gearRig({ prepare: halves(low, high) });

    expectError(await rig.get(GROUPS), 'unreachable');
    expect(rig.emitted(GROUPS)).toEqual([]);
  });

  it.each(UNKNOWN)(
    '[18 §12] a SET is `unreachable`, with no ADD or REMOVE, with $name',
    async ({ low, high }) => {
      const { rig, bus } = await gearRig({ prepare: halves(low, high) });
      bus.clear();

      expectError(await rig.set(GROUPS, [3]), 'unreachable');
      await rig.settle();

      expect(bus.frames().filter(isGroupCommand)).toEqual([]);
    },
  );

  it('[18 §5.2] a SET reads them again, then sends the difference', async () => {
    const { rig, bus } = await gearRig();
    expectError(await rig.get(GROUPS), 'unreachable');
    bus.gear(5, [0, 2]);
    bus.clear();

    bodyOf(await rig.set(GROUPS, [2, 3]));

    const frames = bus.frames();
    expect(frames.slice(0, 2)).toEqual(expect.arrayContaining([LOW, HIGH]));
    expect(frames.slice(2)).toHaveLength(2);
    expect(frames.slice(2)).toEqual(
      expect.arrayContaining([DaliFrames.removeFromGroup(G5, 0), DaliFrames.addToGroup(G5, 3)]),
    );
    expect(await getBody(rig, GROUPS)).toEqual([2, 3]);
  });
});

describe('known groups', () => {
  it('[18 §12] both halves give one array', async () => {
    const { rig } = await gearRig({ prepare: halves(0b101, 0b10) });

    expect(await getBody(rig, GROUPS)).toEqual([0, 2, 9]);
  });

  it('[18 §5.2] a gear in no group reads an empty array', async () => {
    const { rig } = await gearRig({ prepare: halves(0, 0) });

    expect(await getBody(rig, GROUPS)).toEqual([]);
  });

  it.each([
    {
      name: 'some added, some removed',
      groups: [0, 3, 15],
      frames: [
        DaliFrames.removeFromGroup(G5, 2),
        DaliFrames.removeFromGroup(G5, 9),
        DaliFrames.addToGroup(G5, 3),
        DaliFrames.addToGroup(G5, 15),
      ],
    },
    { name: 'one added', groups: [0, 2, 8, 9], frames: [DaliFrames.addToGroup(G5, 8)] },
    {
      name: 'all removed',
      groups: [],
      frames: [
        DaliFrames.removeFromGroup(G5, 0),
        DaliFrames.removeFromGroup(G5, 2),
        DaliFrames.removeFromGroup(G5, 9),
      ],
    },
  ])(
    '[18 §9.1] a SET sends only the difference, to this gear: $name',
    async ({ groups, frames }) => {
      const { rig, bus } = await gearRig({
        prepare: (b) => {
          b.gear(5, [0, 2, 9]);
        },
      });
      bus.clear();

      expect(bodyOf(await rig.set(GROUPS, groups))).toEqual(groups);
      await rig.settle();

      expect(bus.frames()).toHaveLength(frames.length);
      expect(bus.frames()).toEqual(expect.arrayContaining(frames));
      expect(bus.groupsOn(5)).toEqual(groups);
      expect(await getBody(rig, GROUPS)).toEqual(groups);
      expect(rig.emitted(GROUPS).at(-1)).toEqual(groups);
    },
  );

  it.each([
    { name: 'in the same order', groups: [0, 2, 9] },
    { name: 'in another order', groups: [9, 0, 2] },
  ])('[18 §9.1] an unchanged SET $name sends no ADD or REMOVE', async ({ groups }) => {
    const { rig, bus } = await gearRig({
      prepare: (b) => {
        b.gear(5, [0, 2, 9]);
      },
    });
    bus.clear();

    bodyOf(await rig.set(GROUPS, groups));
    await rig.settle();

    expect(bus.frames().filter(isGroupCommand)).toEqual([]);
  });

  it('[18 §9.1] a group number above 15 is `bad-payload`, with no frame', async () => {
    const { rig, bus, kv } = await gearRig({
      prepare: (b) => {
        b.gear(5, [0]);
      },
    });
    bus.clear();

    expectError(await rig.set(GROUPS, [1, 16]), 'bad-payload');
    await rig.settle();

    expect(bus.frames()).toEqual([]);
    expect(kv.data.get(GEAR)).toEqual({});
  });
});
