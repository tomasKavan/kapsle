import { describe, expect, it } from 'vitest';

import type { DaliFrame } from './frame-model.js';
import { DaliFrames } from './frames.js';
import {
  commission,
  commissioningRig,
  expectRefusal,
  FAILURES,
  type CommissioningBus,
} from './testing/commissioning-fixtures.js';
import type { Rig } from './testing/dali-driver-fixtures.js';
import { bodyOf, expectError, pass, sent, short } from './testing/gear-fixtures.js';

const MINUTE = 60_000;

const discover = (rig: Rig, busIndex = 0) => commission(rig, 'discoverNextDevice', { busIndex });
const set = (rig: Rig, addr: number, busIndex = 0) =>
  commission(rig, 'setShortAddress', { busIndex, addr });
const free = (rig: Rig, addr: number, busIndex = 0) =>
  commission(rig, 'freeShortAddress', { busIndex, addr });
const freeAll = (rig: Rig, busIndex = 0) => commission(rig, 'freeAllShortAddresses', { busIndex });

const sameAs = (frame: DaliFrame) => (other: DaliFrame) =>
  other.addressByte === frame.addressByte && other.dataByte === frame.dataByte;

const indexOf = (bus: CommissioningBus, frame: DaliFrame): number =>
  bus.frames().findIndex(sameAs(frame));

/** A rig with one unaddressed gear on bus 0, already found. */
async function foundRig() {
  const setup = await commissioningRig({
    prepare: (b) => {
      b.add(0x102030);
    },
  });
  bodyOf(await discover(setup.rig));
  const [gear] = setup.bus.gears;
  if (gear === undefined) throw new Error('no gear');
  setup.bus.clear();
  return { ...setup, gear };
}

describe('setShortAddress', () => {
  it('[18 §11] programs, verifies, then withdraws the device found last', async () => {
    const { rig, bus, gear } = await foundRig();

    bodyOf(await set(rig, 12));

    expect(gear.shortAddr).toBe(12);
    expect(gear.withdrawn).toBe(true);
    const program = indexOf(bus, DaliFrames.programShortAddress(12));
    const verify = indexOf(bus, DaliFrames.verifyShortAddress(12));
    const withdraw = bus.frames().findLastIndex(sameAs(DaliFrames.withdraw()));
    expect(program).toBeGreaterThanOrEqual(0);
    expect(verify).toBeGreaterThan(program);
    expect(withdraw).toBeGreaterThan(verify);
  });

  it('[18 §11] a withdrawn device is not found again', async () => {
    const { rig } = await foundRig();
    bodyOf(await set(rig, 0));

    expect(bodyOf(await discover(rig))).toEqual({ outcome: 'none' });
  });

  it('[18 §11] a found device without a short address is withdrawn, not answered twice', async () => {
    const { rig, gear } = await foundRig();

    expect(bodyOf(await discover(rig))).toEqual({ outcome: 'none' });

    expect(gear.shortAddr).toBeUndefined();
  });

  it('[18 §11] it acts on the device found last, not on one found before', async () => {
    const { rig, bus } = await commissioningRig({
      prepare: (b) => {
        b.add(1);
        b.add(2);
      },
    });
    bodyOf(await discover(rig));
    bodyOf(await discover(rig));

    bodyOf(await set(rig, 4));

    expect(bus.gears.map((g) => g.shortAddr)).toEqual([undefined, 4]);
  });

  it('[18 §12] with no found device it is `no-device` and sends nothing', async () => {
    const { rig, bus } = await commissioningRig({
      prepare: (b) => {
        b.add(1);
      },
    });

    expectRefusal(await set(rig, 1), 'no-device');

    expect(bus.frames()).toEqual([]);
  });

  it('[18 §11] the session of another bus gives no device', async () => {
    const { rig, other } = await foundRig();

    expectRefusal(await set(rig, 1, 1), 'no-device');

    expect(other.frames()).toEqual([]);
  });

  it('[18 §11] after `none` it is `no-device` and sends nothing', async () => {
    const { rig, bus } = await foundRig();
    bodyOf(await discover(rig));
    bus.clear();

    expectRefusal(await set(rig, 1), 'no-device');

    expect(bus.frames()).toEqual([]);
  });

  it('[18 §11] a session 14 minutes old still has its device', async () => {
    const { rig, gear } = await foundRig();
    await pass(rig, 14 * MINUTE);

    bodyOf(await set(rig, 1));

    expect(gear.shortAddr).toBe(1);
  });

  it('[18 §11] a session older than 15 minutes is `no-device` and sends nothing', async () => {
    const { rig, bus } = await foundRig();
    await pass(rig, 16 * MINUTE);
    bus.clear();

    expectRefusal(await set(rig, 1), 'no-device');

    expect(bus.frames()).toEqual([]);
  });

  it('[18 §11] a device that has its address is `no-device`, nothing sent', async () => {
    const { rig, bus, gear } = await foundRig();
    bodyOf(await set(rig, 1));
    bus.clear();

    expectRefusal(await set(rig, 2), 'no-device');

    expect(bus.frames()).toEqual([]);
    expect(gear.shortAddr).toBe(1);
  });

  it('[18 §12] no answer to verify is `verify-failed`; the repeated call works', async () => {
    const { rig, bus, gear } = await foundRig();
    gear.ignoresProgram = true;

    expectRefusal(await set(rig, 3), 'verify-failed');
    expect(bus.frames().filter(sameAs(DaliFrames.withdraw()))).toEqual([]);

    gear.ignoresProgram = false;
    bodyOf(await set(rig, 3));
    expect(gear.shortAddr).toBe(3);
    expect(gear.withdrawn).toBe(true);
  });

  it('[18 §5] a garbled answer to verify is an answer, not `verify-failed`', async () => {
    const { rig, bus } = await foundRig();
    const verify = DaliFrames.verifyShortAddress(3);
    bus.intercept = (f) => (sameAs(verify)(f) ? sent(verify, { garbled: true }) : undefined);

    bodyOf(await set(rig, 3));
  });

  it('[18 §3.1] every frame of it has priority `commissioning`', async () => {
    const { rig, bus } = await foundRig();

    bodyOf(await set(rig, 3));

    expect(bus.log().length).toBeGreaterThan(0);
    expect(bus.log().filter((s) => s.priority !== 'commissioning')).toEqual([]);
  });
});

describe('freeShortAddress and freeAllShortAddresses', () => {
  const addressed = () =>
    commissioningRig({
      prepare: (a, b) => {
        a.add(1, { shortAddr: 5 });
        a.add(2, { shortAddr: 6 });
        b.add(3, { shortAddr: 5 });
      },
    });

  const addresses = (bus: CommissioningBus) => bus.gears.map((g) => g.shortAddr);

  it('[18 §11] `freeShortAddress` sends `setDtr(0xFF)` and stores it to that address', async () => {
    const { rig, bus, other } = await addressed();

    bodyOf(await free(rig, 5));

    expect(bus.frames()).toEqual([
      DaliFrames.setDtr(0xff),
      DaliFrames.storeDtrAsShortAddress(short(5)),
    ]);
    expect(addresses(bus)).toEqual([undefined, 6]);
    expect(other.frames()).toEqual([]);
  });

  it('[18 §11] `freeAllShortAddresses` sends the same pair broadcast, on its bus only', async () => {
    const { rig, bus, other } = await addressed();

    bodyOf(await freeAll(rig));

    expect(bus.frames()).toEqual([
      DaliFrames.setDtr(0xff),
      DaliFrames.storeDtrAsShortAddress({ kind: 'broadcast' }),
    ]);
    expect(addresses(bus)).toEqual([undefined, undefined]);
    expect(other.frames()).toEqual([]);
    expect(addresses(other)).toEqual([5]);
  });

  it.each([
    { name: 'freeShortAddress', call: (rig: Rig) => free(rig, 5) },
    { name: 'freeAllShortAddresses', call: (rig: Rig) => freeAll(rig) },
  ])('[18 §3.1] `$name`: one entry at priority `commissioning`', async ({ call }) => {
    const { rig, bus } = await addressed();

    bodyOf(await call(rig));

    expect(bus.log().map((s) => [s.priority, s.more === true])).toEqual([
      ['commissioning', true],
      ['commissioning', false],
    ]);
  });
});

describe('refused arguments', () => {
  it.each([
    { name: 'setShortAddress', call: (rig: Rig) => set(rig, 1, 2) },
    { name: 'freeShortAddress', call: (rig: Rig) => free(rig, 1, 2) },
    { name: 'freeAllShortAddresses', call: (rig: Rig) => freeAll(rig, 2) },
  ])('[18 §12] `$name` with an unknown `busIndex` is `bad-payload`', async ({ call }) => {
    const { rig, bus, other } = await commissioningRig();

    expectError(await call(rig), 'bad-payload');

    expect(bus.frames()).toEqual([]);
    expect(other.frames()).toEqual([]);
  });

  it.each([
    { name: 'setShortAddress', call: (rig: Rig) => set(rig, 64) },
    { name: 'freeShortAddress', call: (rig: Rig) => free(rig, 64) },
  ])('[18 §11] `$name` with address 64 is `bad-payload`, no frame', async ({ call }) => {
    const { rig, bus } = await foundRig();

    expectError(await call(rig), 'bad-payload');

    expect(bus.frames()).toEqual([]);
  });
});

describe('a failed frame', () => {
  describe.each([
    { name: 'PROGRAM SHORT ADDRESS', frame: DaliFrames.programShortAddress(3) },
    { name: 'VERIFY SHORT ADDRESS', frame: DaliFrames.verifyShortAddress(3) },
  ])('of setShortAddress, at $name', ({ frame }) => {
    it.each(FAILURES)('[18 §11] is answered as `$failure`', async ({ outcome, error }) => {
      const { rig, bus } = await foundRig();
      bus.intercept = (f) => (sameAs(frame)(f) ? outcome : undefined);

      expect(await set(rig, 3)).toMatchObject({ ok: false, error });
    });
  });

  describe.each([
    {
      name: 'freeShortAddress',
      call: (rig: Rig) => free(rig, 5),
      store: DaliFrames.storeDtrAsShortAddress(short(5)),
    },
    {
      name: 'freeAllShortAddresses',
      call: (rig: Rig) => freeAll(rig),
      store: DaliFrames.storeDtrAsShortAddress({ kind: 'broadcast' }),
    },
  ])('of $name', ({ call, store }) => {
    it.each(FAILURES)('[18 §11] is answered as `$failure`', async ({ outcome, error }) => {
      const { rig, bus } = await commissioningRig();
      bus.intercept = (f) => (sameAs(store)(f) ? outcome : undefined);

      expect(await call(rig)).toMatchObject({ ok: false, error });
    });

    it('[18 §3.1] a failed `setDtr` sends nothing more', async () => {
      const { rig, bus } = await commissioningRig();
      const [{ outcome, error }] = FAILURES;
      bus.intercept = () => outcome;

      expect(await call(rig)).toMatchObject({ ok: false, error });

      expect(bus.frames()).toEqual([DaliFrames.setDtr(0xff)]);
    });
  });
});
