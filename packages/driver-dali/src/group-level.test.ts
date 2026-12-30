import { describe, expect, it } from 'vitest';

import { DaliFrames } from './frames.js';
import { expectError, gearRig, getBody, introspect, pass } from './testing/gear-fixtures.js';
import { FAILED, G2, gearTail, GROUP, groupRig, set } from './testing/group-fixtures.js';

const SETTINGS = [
  { field: 'fadeTime', value: 7, store: DaliFrames.storeDtrAsFadeTime(G2) },
  { field: 'fadeRate', value: 9, store: DaliFrames.storeDtrAsFadeRate(G2) },
  { field: 'powerOnLevel', value: 128, store: DaliFrames.storeDtrAsPowerOnLevel(G2) },
  { field: 'systemFailureLevel', value: 64, store: DaliFrames.storeDtrAsSystemFailureLevel(G2) },
];

describe('the groups of a bus', () => {
  it('[18 §7] all 16 are bound per bus, in `bus.<i>/group`', async () => {
    const { rig } = await gearRig({ records: {}, twoBuses: true });

    const { devices, groups } = await introspect(rig);
    const bound = devices.filter((device) => device.kind === 'dali.group');

    expect(bound).toHaveLength(32);
    for (const bus of [0, 1]) {
      for (let n = 0; n < 16; n += 1) {
        expect(bound).toContainEqual(
          expect.objectContaining({
            tail: `bus.${String(bus)}.group.${String(n)}`,
            group: `bus.${String(bus)}/group`,
          }),
        );
      }
      expect(groups?.[`bus.${String(bus)}/group`]).toMatchObject({
        label: { en: 'Groups' },
        parent: `bus.${String(bus)}`,
      });
    }
  });
});

describe('SET of the level of a group', () => {
  it.each([
    {
      name: 'SET 0 is DAPC 0',
      value: { intensity: 0 },
      frames: [DaliFrames.off(G2, { fade: true })],
    },
    {
      name: 'an instant SET 0 is OFF',
      value: { intensity: 0, instant: true },
      frames: [DaliFrames.off(G2)],
    },
    {
      name: 'a nonzero SET is DAPC',
      value: { intensity: 100 },
      frames: [DaliFrames.dapc(G2, 100)],
    },
    {
      name: 'an instant nonzero SET is `enableDapcSequence` → `dapc`',
      value: { intensity: 100, instant: true },
      frames: [DaliFrames.enableDapcSequence(G2), DaliFrames.dapc(G2, 100)],
    },
  ])('[18 §9.4] $name, to the group, with no read-back', async ({ value, frames }) => {
    const setup = await groupRig();

    await set(setup, GROUP, value);
    await pass(setup.rig, 1_000);

    expect(setup.bus.frames()).toEqual(frames);
    expect(await getBody(setup.rig, GROUP)).toEqual({ intensity: value.intensity });
    expect(setup.rig.emitted(GROUP)).toEqual([{ intensity: value.intensity }]);
    expect(setup.bus.controller.sent.slice(-frames.length).map((s) => s.more === true)).toEqual(
      frames.map((_, i) => i < frames.length - 1),
    );
  });

  it('[18 §12] every current member caches the level and emits, and no other gear', async () => {
    const setup = await groupRig();

    await set(setup, GROUP, { intensity: 100 });

    for (const n of [5, 7]) {
      expect(await getBody(setup.rig, gearTail(n))).toEqual({ intensity: 100 });
      expect(setup.rig.emitted(gearTail(n))).toEqual([{ intensity: 100 }]);
    }
    expectError(await setup.rig.get(gearTail(6)), 'unreachable');
    expect(setup.rig.emitted(gearTail(6))).toEqual([]);
  });
});

describe('SET of a setting of a group', () => {
  it.each(SETTINGS)(
    '[18 §9.4] `$field` is the DTR and the store, to the group',
    async ({ field, value, store }) => {
      const setup = await groupRig();

      await set(setup, `${GROUP}.${field}`, value);

      expect(setup.bus.frames()).toEqual([DaliFrames.setDtr(value), store]);
      expect(setup.bus.controller.sent.slice(-2).map((s) => s.more === true)).toEqual([
        true,
        false,
      ]);
    },
  );

  it.each(SETTINGS)(
    '[18 §12] `$field` is cached and emitted by the group and every current member',
    async ({ field, value }) => {
      const setup = await groupRig();

      await set(setup, `${GROUP}.${field}`, value);

      for (const name of [GROUP, gearTail(5), gearTail(7)]) {
        expect(await getBody(setup.rig, `${name}.${field}`), name).toBe(value);
        expect(setup.rig.emitted(`${name}.${field}`), name).toEqual([value]);
      }
      expectError(await setup.rig.get(`${gearTail(6)}.${field}`), 'unreachable');
    },
  );
});

describe('the cache of a group', () => {
  it('[18 §12] a later SET of one gear does not change it', async () => {
    const setup = await groupRig();
    await set(setup, GROUP, { intensity: 100 });
    for (const { field, value } of SETTINGS) await set(setup, `${GROUP}.${field}`, value);

    await set(setup, gearTail(5), { intensity: 30 });
    for (const { field } of SETTINGS) await set(setup, `${gearTail(5)}.${field}`, 3);

    expect(await getBody(setup.rig, GROUP)).toEqual({ intensity: 100 });
    expect(setup.rig.emitted(GROUP)).toEqual([{ intensity: 100 }]);
    for (const { field, value } of SETTINGS) {
      expect(await getBody(setup.rig, `${GROUP}.${field}`)).toBe(value);
      expect(setup.rig.emitted(`${GROUP}.${field}`)).toEqual([value]);
    }
  });

  it('[18 §9.4] a failed SET of the level changes no cache', async () => {
    const setup = await groupRig();
    setup.bus.answer(DaliFrames.dapc(G2, 100), FAILED);

    expectError(await setup.rig.set(GROUP, { intensity: 100 }), 'unreachable');
    await setup.rig.settle();

    for (const name of [GROUP, gearTail(5), gearTail(7)]) {
      expectError(await setup.rig.get(name), 'unreachable');
      expect(setup.rig.emitted(name)).toEqual([]);
    }
  });

  it.each(SETTINGS)(
    '[18 §9.4] a failed SET of `$field` changes no cache and stores nothing',
    async ({ field, value, store }) => {
      const setup = await groupRig();
      setup.bus.answer(store, FAILED);

      expectError(await setup.rig.set(`${GROUP}.${field}`, value), 'unreachable');
      await setup.rig.settle();

      for (const name of [GROUP, gearTail(5), gearTail(7)]) {
        expectError(await setup.rig.get(`${name}.${field}`), 'unreachable');
      }
      expect([...setup.kv.data]).toEqual([
        ['bus.0.gear.5', {}],
        ['bus.0.gear.6', {}],
        ['bus.0.gear.7', {}],
      ]);
    },
  );
});
