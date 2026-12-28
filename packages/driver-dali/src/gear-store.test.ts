import { describe, expect, it } from 'vitest';

import { DaliFrames } from './frames.js';
import {
  bodyOf,
  expectError,
  gearRig,
  gearTails,
  getBody,
  introspect,
  short,
} from './testing/gear-fixtures.js';

const SAVE = 'commissioning.saveDevice';
const REMOVE = 'commissioning.removeGear';
const GEAR = 'bus.0.gear.5';
const G5 = short(5);
const AT = { busIndex: 0, shortAddr: 5 };

describe('saveDevice and removeGear', () => {
  it.each([
    { name: 'with a label', args: { ...AT, label: 'Hall' } },
    { name: 'without a label', args: AT },
  ])('[18 §11] `saveDevice` $name binds the gear, also a silent one', async ({ args }) => {
    const { rig } = await gearRig({ records: {} });

    // The bus of this rig answers no query.
    bodyOf(await rig.call(SAVE, args));

    expect(await gearTails(rig)).toEqual([GEAR]);
  });

  it('[18 §11] `removeGear` unbinds the gear', async () => {
    const { rig } = await gearRig({ records: {} });
    bodyOf(await rig.call(SAVE, AT));

    bodyOf(await rig.call(REMOVE, AT));

    expect(await gearTails(rig)).toEqual([]);
    expectError(await rig.get(GEAR), 'unknown-address');
  });

  it.each([
    { name: 'an unknown `busIndex`', args: { busIndex: 1, shortAddr: 5 } },
    { name: 'short address 64', args: { busIndex: 0, shortAddr: 64 } },
    { name: 'short address -1', args: { busIndex: 0, shortAddr: -1 } },
  ])('[18 §11] $name is `bad-payload` before any frame', async ({ args }) => {
    const { rig, bus, kv } = await gearRig({ records: {} });
    bus.clear();

    expectError(await rig.call(SAVE, args), 'bad-payload');
    expectError(await rig.call(REMOVE, args), 'bad-payload');
    await rig.settle();

    expect(bus.frames()).toEqual([]);
    expect([...kv.data]).toEqual([]);
    expect(await gearTails(rig)).toEqual([]);
  });
});

describe('the record of a gear', () => {
  it.each([
    { name: 'with the label', args: { ...AT, label: 'Hall' }, record: { label: 'Hall' } },
    { name: 'empty without one', args: AT, record: {} },
  ])('[18 §11.1] it is at the tail of the device, $name', async ({ args, record }) => {
    const { rig, kv } = await gearRig({ records: {} });

    bodyOf(await rig.call(SAVE, args));

    expect([...kv.data]).toEqual([[GEAR, record]]);
  });

  it('[18 §11.1] a second `saveDevice` changes the label and keeps the rest', async () => {
    const { rig, kv } = await gearRig({ records: { [GEAR]: { label: 'Hall', fadeTime: 3 } } });

    bodyOf(await rig.call(SAVE, { ...AT, label: 'Kitchen' }));

    expect(kv.data.get(GEAR)).toEqual({ label: 'Kitchen', fadeTime: 3 });
    expect(await gearTails(rig)).toEqual([GEAR]);
  });

  it('[18 §11.1] `removeGear` deletes it', async () => {
    const { rig, kv } = await gearRig({ records: { [GEAR]: {}, 'bus.0.gear.6': {} } });

    bodyOf(await rig.call(REMOVE, AT));

    expect([...kv.data.keys()]).toEqual(['bus.0.gear.6']);
  });

  it('[18 §11] records are replayed at `configure()`, on each bus', async () => {
    const { rig } = await gearRig({
      records: { 'bus.0.gear.5': { label: 'Hall' }, 'bus.0.gear.63': {}, 'bus.1.gear.0': {} },
      twoBuses: true,
    });

    expect(await gearTails(rig)).toEqual(['bus.0.gear.5', 'bus.0.gear.63', 'bus.1.gear.0']);
  });

  it('[18 §11.1] no level and no tapped value is stored', async () => {
    const { rig, bus, kv } = await gearRig({ records: {} });
    bodyOf(await rig.call(SAVE, { ...AT, label: 'Hall' }));

    bodyOf(await rig.set(GEAR, { intensity: 100 }));
    for (const field of ['minLevel', 'maxLevel', 'powerOnLevel', 'systemFailureLevel']) {
      bodyOf(await rig.set(`${GEAR}.${field}`, 90));
    }
    bus.tap(DaliFrames.dapc(G5, 120));
    bus.tap(DaliFrames.setDtr(7));
    bus.tap(DaliFrames.storeDtrAsFadeTime(G5));
    await rig.settle();

    expect(await getBody(rig, `${GEAR}.fadeTime`)).toBe(7);
    expect([...kv.data]).toEqual([[GEAR, { label: 'Hall' }]]);
  });
});

describe('the groups of the gears', () => {
  it('[18 §7] `bus.<i>/gear` holds the gears, `driver` holds `commissioning`', async () => {
    const { rig } = await gearRig({
      records: { 'bus.0.gear.5': {}, 'bus.1.gear.6': {} },
      twoBuses: true,
    });

    const { devices, groups } = await introspect(rig);

    expect(devices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ tail: 'bus.0.gear.5', group: 'bus.0/gear' }),
        expect.objectContaining({ tail: 'bus.1.gear.6', group: 'bus.1/gear' }),
        expect.objectContaining({
          tail: 'commissioning',
          kind: 'dali.commissioning',
          group: 'driver',
        }),
      ]),
    );
    expect(groups?.['driver']).toMatchObject({ label: { en: 'Driver' } });
  });
});
