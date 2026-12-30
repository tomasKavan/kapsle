import { describe, expect, it } from 'vitest';

import type { DaliAddress } from './frame-model.js';
import { DaliFrames } from './frames.js';
import { expectError, gearRig, getBody, short } from './testing/gear-fixtures.js';
import { G2, gearTail, GROUP, groupRig, set } from './testing/group-fixtures.js';

const BROADCAST: DaliAddress = { kind: 'broadcast' };
const MEMBERS = [gearTail(5), gearTail(7)];
const OUTSIDER = gearTail(6);

/** The design gives no order after a tap. */
const sorted = (value: unknown): unknown =>
  Array.isArray(value) ? value.map(Number).toSorted((a, b) => a - b) : value;

describe('a tapped level', () => {
  it.each([
    { name: 'DAPC', frame: DaliFrames.dapc(G2, 77), intensity: 77 },
    { name: 'OFF', frame: DaliFrames.off(G2), intensity: 0 },
    { name: 'DAPC 0', frame: DaliFrames.off(G2, { fade: true }), intensity: 0 },
  ])(
    '[18 §12] $name to a group updates it and its current members',
    async ({ frame, intensity }) => {
      const setup = await groupRig();

      setup.bus.tap(frame);
      await setup.rig.settle();

      for (const name of [GROUP, ...MEMBERS]) {
        expect(await getBody(setup.rig, name), name).toEqual({ intensity });
        expect(setup.rig.emitted(name), name).toEqual([{ intensity }]);
      }
      expectError(await setup.rig.get(OUTSIDER), 'unreachable');
      expect(setup.bus.frames()).toEqual([]);
    },
  );

  it('[18 §12] a broadcast updates the gears and no group', async () => {
    const setup = await groupRig();
    await set(setup, GROUP, { intensity: 100 });

    setup.bus.tap(DaliFrames.dapc(BROADCAST, 77));
    await setup.rig.settle();

    for (const name of [...MEMBERS, OUTSIDER]) {
      expect(await getBody(setup.rig, name), name).toEqual({ intensity: 77 });
    }
    expect(await getBody(setup.rig, GROUP)).toEqual({ intensity: 100 });
    expectError(await setup.rig.get('bus.0.group.3'), 'unreachable');
  });
});

describe('a tapped store to a group', () => {
  it.each([
    ['fadeTime', 7, DaliFrames.storeDtrAsFadeTime(G2)],
    ['fadeRate', 9, DaliFrames.storeDtrAsFadeRate(G2)],
    ['powerOnLevel', 128, DaliFrames.storeDtrAsPowerOnLevel(G2)],
    ['systemFailureLevel', 64, DaliFrames.storeDtrAsSystemFailureLevel(G2)],
  ])('[18 §10] `%s` updates the group and its members', async (field, value, store) => {
    const setup = await groupRig();

    setup.bus.tap(DaliFrames.setDtr(value));
    setup.bus.tap(store);
    await setup.rig.settle();

    for (const name of [GROUP, ...MEMBERS]) {
      expect(await getBody(setup.rig, `${name}.${field}`), name).toBe(value);
      expect(setup.rig.emitted(`${name}.${field}`), name).toEqual([value]);
    }
    expectError(await setup.rig.get(`${OUTSIDER}.${field}`), 'unreachable');
  });

  it.each([
    ['minLevel', 85, DaliFrames.storeDtrAsMinLevel(G2)],
    ['maxLevel', 230, DaliFrames.storeDtrAsMaxLevel(G2)],
  ])('[18 §10] `%s` updates the members, so the limit too', async (field, value, store) => {
    const setup = await groupRig();

    setup.bus.tap(DaliFrames.setDtr(value));
    setup.bus.tap(store);
    await setup.rig.settle();

    for (const name of MEMBERS) expect(await getBody(setup.rig, `${name}.${field}`)).toBe(value);
    expect(await getBody(setup.rig, `${GROUP}.${field}`)).toBe(value);
    expectError(await setup.rig.get(`${OUTSIDER}.${field}`), 'unreachable');
  });

  it('[18 §10] it stores nothing', async () => {
    const setup = await groupRig();

    setup.bus.tap(DaliFrames.setDtr(7));
    setup.bus.tap(DaliFrames.storeDtrAsFadeTime(G2));
    setup.bus.tap(DaliFrames.storeDtrAsFadeRate(G2));
    await setup.rig.settle();

    expect(await getBody(setup.rig, `${GROUP}.fadeTime`)).toBe(7);
    expect([...setup.kv.data.values()]).toEqual([{}, {}, {}]);
    expect(setup.kv.data.has(GROUP)).toBe(false);
  });
});

describe('a tapped ADD or REMOVE to a group', () => {
  it.each([
    { name: 'ADD', frame: DaliFrames.addToGroup(G2, 4), members: [2, 4], outsider: [3] },
    { name: 'REMOVE', frame: DaliFrames.removeFromGroup(G2, 2), members: [], outsider: [3] },
  ])('[18 §10] $name changes the `groups` of its members', async ({ frame, members, outsider }) => {
    const setup = await groupRig();

    setup.bus.tap(frame);
    await setup.rig.settle();

    for (const name of MEMBERS) {
      expect(sorted(await getBody(setup.rig, `${name}.groups`)), name).toEqual(members);
      expect(sorted(setup.rig.emitted(`${name}.groups`).at(-1)), name).toEqual(members);
    }
    expect(await getBody(setup.rig, `${OUTSIDER}.groups`)).toEqual(outsider);
  });
});

describe('two buses', () => {
  const twoBuses = () =>
    gearRig({
      records: { 'bus.0.gear.5': {}, 'bus.1.gear.5': {} },
      twoBuses: true,
      prepare: (a, b) => {
        a.gear(5, [2]);
        b.gear(5, [2]);
      },
    });

  it('[18 §12] a SET of a group never touches the other bus', async () => {
    const setup = await twoBuses();
    setup.bus.clear();
    setup.other.clear();

    await set(setup, 'bus.1.group.2', { intensity: 100 });
    await set(setup, 'bus.1.group.2.fadeTime', 5);

    expect(setup.bus.frames()).toEqual([]);
    expect(setup.other.frames()).toEqual([
      DaliFrames.dapc(G2, 100),
      DaliFrames.setDtr(5),
      DaliFrames.storeDtrAsFadeTime(G2),
    ]);
    expect(await getBody(setup.rig, 'bus.1.gear.5')).toEqual({ intensity: 100 });
    for (const name of [GROUP, gearTail(5)]) {
      expectError(await setup.rig.get(name), 'unreachable');
      expectError(await setup.rig.get(`${name}.fadeTime`), 'unreachable');
    }
    expect([...setup.kv.data.keys()].sort()).toEqual([
      'bus.0.gear.5',
      'bus.1.gear.5',
      'bus.1.group.2',
    ]);
  });

  it('[18 §12] a tap on one bus never touches the other', async () => {
    const setup = await twoBuses();

    setup.other.tap(DaliFrames.dapc(G2, 77));
    setup.other.tap(DaliFrames.addToGroup(short(5), 4));
    await setup.rig.settle();

    expect(await getBody(setup.rig, 'bus.1.group.2')).toEqual({ intensity: 77 });
    expectError(await setup.rig.get(GROUP), 'unreachable');
    expectError(await setup.rig.get(gearTail(5)), 'unreachable');
    expect(await getBody(setup.rig, `${gearTail(5)}.groups`)).toEqual([2]);
  });
});
