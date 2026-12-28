import { describe, expect, it } from 'vitest';

import type { DaliFrame } from './frame-model.js';
import { DaliFrames } from './frames.js';
import {
  answered,
  expectError,
  gearRig,
  getBody,
  pass,
  short,
  statusQuery,
  type GearBus,
} from './testing/gear-fixtures.js';

const GEAR = 'bus.0.gear.5';
const G5 = short(5);
const ROUND = 5 * 60_000;
const TWO = { 'bus.0.gear.5': {}, 'bus.0.gear.6': {} };

/** Bits 1 and 2: lamp failure and lamp power on. */
const STATUS = {
  controlGearFailure: false,
  lampFailure: true,
  lampPowerOn: true,
  limitError: false,
  fadeRunning: false,
  resetState: false,
  missingShortAddress: false,
  powerCycleSeen: false,
};

const isStatus = (f: DaliFrame) =>
  [statusQuery(5), statusQuery(6)].some(
    (query) => f.addressByte === query.addressByte && f.dataByte === query.dataByte,
  );
const statusFrames = (bus: GearBus) => bus.frames().filter(isStatus);

describe('the `status` poll', () => {
  it('[18 §12] one query per saved gear at start', async () => {
    const { bus } = await gearRig({ records: TWO });

    expect(bus.count(statusQuery(5))).toBe(1);
    expect(bus.count(statusQuery(6))).toBe(1);
  });

  it('[18 §12] it is the only recurring traffic: again after 5 minutes', async () => {
    const { rig, bus } = await gearRig({ records: TWO });
    bus.clear();

    await pass(rig, ROUND - 1);
    expect(bus.frames()).toEqual([]);

    await pass(rig, 1);
    expect(bus.frames()).toHaveLength(2);
    expect(bus.frames()).toEqual(expect.arrayContaining([statusQuery(5), statusQuery(6)]));

    await pass(rig, ROUND);
    expect(bus.frames()).toHaveLength(4);
    expect(statusFrames(bus)).toHaveLength(4);
  });

  it('[18 §12] never two of them wait, whatever the depth of the controller', async () => {
    const { rig, bus } = await gearRig({ records: TWO, queue: { depth: 8 } });
    bus.clear();
    const release = bus.controller.hold(isStatus);

    await pass(rig, ROUND);
    expect(statusFrames(bus)).toHaveLength(1);

    release();
    await rig.settle();
    expect(statusFrames(bus)).toHaveLength(2);
  });

  it('[18 §3.1] the poll is `poll` priority: a client SET goes first', async () => {
    const { rig, bus } = await gearRig({ records: TWO, queue: { depth: 1, priorities: true } });
    bus.clear();
    const before = bus.controller.sent.length;
    const release = bus.controller.hold(isStatus);

    await pass(rig, ROUND);
    const set = rig.set(GEAR, { intensity: 100 });
    await rig.settle();
    release();
    expect(await set).toMatchObject({ ok: true });
    await rig.settle();

    expect(bus.frames()[1]).toEqual(DaliFrames.dapc(G5, 100));
    expect(bus.controller.sent.slice(before).map((s) => s.priority)).toEqual([
      'poll',
      'set',
      'poll',
    ]);
  });

  it('[18 §10] the answer is cached and emitted', async () => {
    const { rig, bus } = await gearRig();
    bus.answer(statusQuery(5), answered(statusQuery(5), 0b0000_0110));

    await pass(rig, ROUND);

    expect(await getBody(rig, `${GEAR}.status`)).toEqual(STATUS);
    expect(rig.emitted(`${GEAR}.status`)).toEqual([STATUS]);
  });

  it('[18 §10] no answer keeps the last one', async () => {
    const { rig, bus } = await gearRig();
    bus.answer(statusQuery(5), answered(statusQuery(5), 0b0000_0110));
    await pass(rig, ROUND);
    bus.answer(statusQuery(5));

    await pass(rig, ROUND);

    expect(await getBody(rig, `${GEAR}.status`)).toEqual(STATUS);
  });

  it('[18 §10] a gear that never answered has no `status`', async () => {
    const { rig } = await gearRig();

    await pass(rig, ROUND);

    expectError(await rig.get(`${GEAR}.status`), 'unreachable');
  });

  it('[18 §10] a removed gear is no longer polled', async () => {
    const { rig, bus } = await gearRig({ records: TWO });
    expect(await rig.call('commissioning.removeGear', { busIndex: 0, shortAddr: 6 })).toMatchObject(
      {
        ok: true,
      },
    );
    bus.clear();

    await pass(rig, ROUND);

    expect(bus.count(statusQuery(5))).toBe(1);
    expect(bus.count(statusQuery(6))).toBe(0);
  });

  it('[18 §10] driver `stop()` ends the poll', async () => {
    const { rig, bus } = await gearRig();
    expect(bus.count(statusQuery(5))).toBe(1);
    await rig.driver.drain();
    await rig.driver.stop();
    bus.clear();

    await pass(rig, 3 * ROUND);

    expect(bus.frames()).toEqual([]);
  });
});
