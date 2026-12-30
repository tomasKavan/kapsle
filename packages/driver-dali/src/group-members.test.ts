import type { Value } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import { DaliFrames } from './frames.js';
import {
  bodyOf,
  expectError,
  gearRig,
  getBody,
  groupsHighQuery,
  groupsLowQuery,
  short,
  type GearRig,
} from './testing/gear-fixtures.js';
import {
  G2,
  gearTail,
  GROUP,
  groupRig,
  isGroupsQuery,
  same,
  set,
} from './testing/group-fixtures.js';

const MIN = `${GROUP}.minLevel`;
const MAX = `${GROUP}.maxLevel`;
const GEAR = gearTail(5);
const FADE_TIME = DaliFrames.storeDtrAsFadeTime(G2);

async function limits(setup: GearRig, shortAddr: number, min: number, max: number): Promise<void> {
  await set(setup, `${gearTail(shortAddr)}.minLevel`, min);
  await set(setup, `${gearTail(shortAddr)}.maxLevel`, max);
}

/** The last `fadeTime` sent to gear 5, by its short address or through group 2. */
function lastFadeTime({ bus }: GearRig): number | undefined {
  let dtr: number | undefined;
  let last: number | undefined;
  for (const frame of bus.frames()) {
    if (frame.addressByte === DaliFrames.setDtr(0).addressByte) dtr = frame.dataByte;
    if (same(frame, FADE_TIME) || same(frame, DaliFrames.storeDtrAsFadeTime(short(5)))) last = dtr;
  }
  return last;
}

/** A new driver on the same kv-store, with gear 5 in group 2. */
const restart = ({ kv }: GearRig): Promise<GearRig> =>
  gearRig({
    kv,
    prepare: (bus) => {
      bus.gear(5, [2]);
    },
  });

describe('the limits of a group', () => {
  it('[18 §12] the lowest `minLevel` and the highest `maxLevel`, as members change', async () => {
    const setup = await groupRig();
    await limits(setup, 5, 50, 200);
    await limits(setup, 6, 10, 250);
    await limits(setup, 7, 90, 220);
    expect(await getBody(setup.rig, MIN)).toBe(50);
    expect(await getBody(setup.rig, MAX)).toBe(220);

    await set(setup, `${gearTail(6)}.groups`, [2, 3]);
    expect(await getBody(setup.rig, MIN)).toBe(10);
    expect(await getBody(setup.rig, MAX)).toBe(250);

    await set(setup, `${gearTail(6)}.groups`, [3]);
    bodyOf(await setup.rig.call('commissioning.removeGear', { busIndex: 0, shortAddr: 5 }));
    expect(await getBody(setup.rig, MIN)).toBe(90);
    expect(await getBody(setup.rig, MAX)).toBe(220);
  });

  it('[18 §12] unknown with no current member', async () => {
    const setup = await groupRig();
    await limits(setup, 5, 50, 200);

    expectError(await setup.rig.get('bus.0.group.9.minLevel'), 'unreachable');
    expectError(await setup.rig.get('bus.0.group.9.maxLevel'), 'unreachable');
  });

  it('[18 §12] unknown while one member’s limit is unknown', async () => {
    const setup = await groupRig();
    await limits(setup, 5, 50, 200);

    expectError(await setup.rig.get(MIN), 'unreachable');
    expectError(await setup.rig.get(MAX), 'unreachable');
  });

  it.each(['minLevel', 'maxLevel'])('[18 §12] a SET of `%s` is refused', async (field) => {
    const setup = await groupRig();

    expectError(await setup.rig.set(`${GROUP}.${field}`, 90), 'unsupported-method');
    await setup.rig.settle();

    expect(setup.bus.frames()).toEqual([]);
  });
});

describe('the current members', () => {
  it('[18 §9.4] the real groups count, not a stale record', async () => {
    const setup = await gearRig({
      records: { [GEAR]: { groups: [2] } },
      prepare: (bus) => {
        bus.gear(5, [2]);
      },
    });
    // Another master takes it out of the group; the record keeps it (§11.1).
    setup.bus.tap(DaliFrames.removeFromGroup(short(5), 2));
    await setup.rig.settle();

    await set(setup, `${GROUP}.fadeTime`, 5);

    expectError(await setup.rig.get(`${GEAR}.fadeTime`), 'unreachable');
    expect(setup.kv.data.get(GEAR)).toEqual({ groups: [2] });
  });

  it('[18 §9.4] a removed or unsaved gear is none', async () => {
    const setup = await groupRig();
    bodyOf(await setup.rig.call('commissioning.removeGear', { busIndex: 0, shortAddr: 5 }));
    setup.bus.gear(9, [2]);

    await set(setup, `${GROUP}.fadeTime`, 5);

    expect(setup.kv.data.has(GEAR)).toBe(false);
    expect(setup.kv.data.has(gearTail(9))).toBe(false);
    expect(setup.kv.data.get(gearTail(7))).toEqual({ fadeTime: 5 });
  });

  it.each([
    { field: 'fadeTime', store: FADE_TIME },
    { field: 'fadeRate', store: DaliFrames.storeDtrAsFadeRate(G2) },
  ])('[18 §9.4] a SET of `$field` first reads unknown groups', async ({ field, store }) => {
    const setup = await gearRig();
    setup.bus.gear(5, [2]);
    setup.bus.clear();

    await set(setup, `${GROUP}.${field}`, 5);

    const frames = setup.bus.frames();
    expect(frames.slice(0, 2)).toEqual(
      expect.arrayContaining([groupsLowQuery(5), groupsHighQuery(5)]),
    );
    expect(frames.slice(2)).toEqual([DaliFrames.setDtr(5), store]);
    expect(await getBody(setup.rig, `${GEAR}.${field}`)).toBe(5);
  });

  it.each([
    { name: 'the level', tail: GROUP, value: { intensity: 100 } },
    { name: '`powerOnLevel`', tail: `${GROUP}.powerOnLevel`, value: 100 },
    { name: '`systemFailureLevel`', tail: `${GROUP}.systemFailureLevel`, value: 100 },
  ])('[18 §12] a SET of $name sends no groups query', async ({ tail, value }) => {
    const setup = await gearRig();
    setup.bus.clear();

    await set(setup, tail, value);

    expect(setup.bus.frames().filter(isGroupsQuery)).toEqual([]);
  });
});

describe('a saved gear with no `groups` in its record', () => {
  const RECORDS: Record<string, Value> = { [GEAR]: { fadeTime: 3 } };

  async function writesAndRestarts(setup: GearRig): Promise<void> {
    await set(setup, `${GROUP}.fadeTime`, 5);

    expect(setup.kv.data.get(GEAR)).toEqual({ fadeTime: 5 });
    expect(setup.kv.data.get(GROUP)).toEqual({ fadeTime: 5 });
    expect(lastFadeTime(await restart(setup))).toBe(5);
  }

  it('[18 §12] its groups are read at `configure()`, so a group SET writes its record', async () => {
    const setup = await gearRig({
      records: RECORDS,
      prepare: (bus) => {
        bus.gear(5, [2]);
      },
    });
    expect(setup.bus.count(groupsLowQuery(5))).toBeGreaterThan(0);
    expect(setup.bus.count(groupsHighQuery(5))).toBeGreaterThan(0);

    await writesAndRestarts(setup);
  });

  it('[18 §12] the groups of a new gear are read after `saveDevice`', async () => {
    const setup = await gearRig({
      records: {},
      prepare: (bus) => {
        bus.gear(5, [2]);
      },
    });
    setup.bus.clear();
    bodyOf(await setup.rig.call('commissioning.saveDevice', { busIndex: 0, shortAddr: 5 }));
    await setup.rig.settle();
    expect(setup.bus.count(groupsLowQuery(5))).toBe(1);

    await writesAndRestarts(setup);
  });

  it('[18 §12] silent at start-up, it answers at the group SET', async () => {
    const setup = await gearRig({ records: RECORDS });
    setup.bus.gear(5, [2]);

    await writesAndRestarts(setup);
  });

  it('[18 §12] silent for good, its cache and record stay and the SET succeeds', async () => {
    const setup = await gearRig({ records: RECORDS });

    await set(setup, `${GROUP}.fadeTime`, 5);

    expect(await getBody(setup.rig, `${GROUP}.fadeTime`)).toBe(5);
    expect(await getBody(setup.rig, `${GEAR}.fadeTime`)).toBe(3);
    expect(setup.kv.data.get(GEAR)).toEqual({ fadeTime: 3 });
  });

  it('[18 §12] unknown groups but group 2 in the record: it is a member', async () => {
    const setup = await gearRig({ records: { [GEAR]: { groups: [2] } } });

    await set(setup, `${GROUP}.fadeTime`, 5);

    expect(await getBody(setup.rig, `${GEAR}.fadeTime`)).toBe(5);
    expect(setup.kv.data.get(GEAR)).toEqual({ groups: [2], fadeTime: 5 });
  });
});
