import { describe, expect, it } from 'vitest';

import type { DaliFrame } from './frame-model.js';
import { DaliFrames } from './frames.js';
import {
  commission,
  commissioningRig,
  FAILURES,
  type CommissioningBus,
} from './testing/commissioning-fixtures.js';
import type { Rig } from './testing/dali-driver-fixtures.js';
import { bodyOf, expectError, pass, sent } from './testing/gear-fixtures.js';

const MINUTE = 60_000;
const INITIALISE = DaliFrames.initialise('unaddressed');
const RANDOMISE = DaliFrames.randomise();

const discover = (rig: Rig, busIndex = 0) => commission(rig, 'discoverNextDevice', { busIndex });

const found = (randomAddress: number) => ({ outcome: 'found', randomAddress });
const NONE = { outcome: 'none' };

const sameAs = (frame: DaliFrame) => (other: DaliFrame) =>
  other.addressByte === frame.addressByte && other.dataByte === frame.dataByte;

const count = (bus: CommissioningBus, frame: DaliFrame): number =>
  bus.frames().filter(sameAs(frame)).length;

describe('the session of discoverNextDevice', () => {
  it('[18 §11] the first call initialises and randomises its own bus only', async () => {
    const { rig, bus, other } = await commissioningRig({
      prepare: (a, b) => {
        a.add(0x123456);
        b.add(0x654321);
      },
    });

    bodyOf(await discover(rig));

    expect(bus.frames().slice(0, 2)).toEqual([INITIALISE, RANDOMISE]);
    expect(count(bus, INITIALISE)).toBe(1);
    expect(count(bus, RANDOMISE)).toBe(1);
    expect(other.frames()).toEqual([]);
  });

  it('[18 §12] a second call within 15 minutes sends no initialise or randomise', async () => {
    const { rig, bus } = await commissioningRig({
      prepare: (b) => {
        b.add(1);
        b.add(2);
      },
    });
    bodyOf(await discover(rig));
    await pass(rig, 14 * MINUTE);
    bus.clear();

    expect(bodyOf(await discover(rig))).toEqual(found(2));

    expect(count(bus, INITIALISE)).toBe(0);
    expect(count(bus, RANDOMISE)).toBe(0);
  });

  it('[18 §12] a call after the clock passed 15 minutes sends both again', async () => {
    const { rig, bus } = await commissioningRig({
      prepare: (b) => {
        b.add(1);
        b.add(2);
      },
    });
    bodyOf(await discover(rig));
    await pass(rig, 16 * MINUTE);
    bus.clear();

    // A new session: the device that got no address is found again.
    expect(bodyOf(await discover(rig))).toEqual(found(1));

    expect(count(bus, INITIALISE)).toBe(1);
    expect(count(bus, RANDOMISE)).toBe(1);
  });

  it('[18 §11] a resumed call does not extend the 15 minutes', async () => {
    const { rig, bus } = await commissioningRig({
      prepare: (b) => {
        b.add(1);
        b.add(2);
        b.add(3);
      },
    });
    bodyOf(await discover(rig));
    await pass(rig, 10 * MINUTE);
    bodyOf(await discover(rig));
    await pass(rig, 6 * MINUTE);
    bus.clear();

    bodyOf(await discover(rig));

    expect(count(bus, INITIALISE)).toBe(1);
  });

  it('[18 §11] `none` sends `terminate()`, and the next call starts a new session', async () => {
    const { rig, bus } = await commissioningRig();

    expect(bodyOf(await discover(rig))).toEqual(NONE);
    expect(bus.frames().at(-1)).toEqual(DaliFrames.terminate());

    bus.clear();
    bus.add(7);
    expect(bodyOf(await discover(rig))).toEqual(found(7));
    expect(count(bus, INITIALISE)).toBe(1);
    expect(count(bus, RANDOMISE)).toBe(1);
  });

  it('[18 §12] the sessions of two buses do not affect each other', async () => {
    const { rig, bus, other } = await commissioningRig({
      prepare: (a, b) => {
        a.add(0x100000);
        a.add(0x200000);
        b.add(0x300000);
        b.add(0x400000);
      },
    });

    expect(bodyOf(await discover(rig, 0))).toEqual(found(0x100000));
    expect(bodyOf(await discover(rig, 1))).toEqual(found(0x300000));
    expect(bodyOf(await discover(rig, 0))).toEqual(found(0x200000));
    expect(bodyOf(await discover(rig, 1))).toEqual(found(0x400000));

    expect(count(bus, INITIALISE)).toBe(1);
    expect(count(other, INITIALISE)).toBe(1);
  });
});

describe('the devices discoverNextDevice finds', () => {
  it('[18 §12] `found` carries the random address', async () => {
    const { rig } = await commissioningRig({
      prepare: (b) => {
        b.add(0xa1b2c3);
      },
    });

    expect(bodyOf(await discover(rig))).toEqual(found(0xa1b2c3));
  });

  it('[18 §12] two calls in a row answer two devices', async () => {
    const { rig } = await commissioningRig({
      prepare: (b) => {
        b.add(0x00ff00);
        b.add(0x00ff01);
      },
    });

    expect(bodyOf(await discover(rig))).toEqual(found(0x00ff00));
    expect(bodyOf(await discover(rig))).toEqual(found(0x00ff01));
  });

  it('[18 §12] with none left the answer is `none`', async () => {
    const { rig } = await commissioningRig({
      prepare: (b) => {
        b.add(5);
      },
    });
    bodyOf(await discover(rig));

    expect(bodyOf(await discover(rig))).toEqual(NONE);
  });

  it('[18 §11] they come lowest random address first, the ends of the range too', async () => {
    const { rig } = await commissioningRig({
      prepare: (b) => {
        for (const address of [0xffffff, 0x800000, 0x000000, 0x7fffff]) b.add(address);
      },
    });

    for (const address of [0x000000, 0x7fffff, 0x800000, 0xffffff]) {
      expect(bodyOf(await discover(rig))).toEqual(found(address));
    }
    expect(bodyOf(await discover(rig))).toEqual(NONE);
  });

  it('[18 §11] a gear that has a short address is not found', async () => {
    const { rig } = await commissioningRig({
      prepare: (b) => {
        b.add(1, { shortAddr: 0 });
        b.add(2);
      },
    });

    expect(bodyOf(await discover(rig))).toEqual(found(2));
    expect(bodyOf(await discover(rig))).toEqual(NONE);
  });

  it('[18 §5] a garbled answer to `COMPARE` counts as yes', async () => {
    const { rig, bus } = await commissioningRig({
      prepare: (b) => {
        b.add(0x0000aa);
      },
    });
    const compare = DaliFrames.compare();
    // Every yes of the bus is unreadable.
    bus.intercept = (frame) => {
      if (!sameAs(compare)(frame)) return undefined;
      const [gear] = bus.gears;
      const search = searchAddressOf(bus.frames());
      return gear !== undefined && !gear.withdrawn && gear.randomAddress <= search
        ? sent(compare, { garbled: true })
        : sent(compare);
    };

    expect(bodyOf(await discover(rig))).toEqual(found(0x0000aa));
  });

  it('[18 §3.1] every frame of it has priority `commissioning`', async () => {
    const { rig, bus } = await commissioningRig({
      prepare: (b) => {
        b.add(3);
      },
    });

    bodyOf(await discover(rig));
    bodyOf(await discover(rig));

    expect(bus.log().length).toBeGreaterThan(0);
    expect(bus.log().filter((s) => s.priority !== 'commissioning')).toEqual([]);
  });
});

/** The search address the frames so far have set. */
function searchAddressOf(frames: readonly DaliFrame[]): number {
  const last = (command: DaliFrame): number =>
    frames.findLast((f) => f.addressByte === command.addressByte)?.dataByte ?? 0xff;
  return (
    (last(DaliFrames.searchAddrH(0)) << 16) |
    (last(DaliFrames.searchAddrM(0)) << 8) |
    last(DaliFrames.searchAddrL(0))
  );
}

describe('a lost answer to `COMPARE`', () => {
  it('[18 §11] a later call of the same session finds the missed gear', async () => {
    const { rig, bus } = await commissioningRig({
      prepare: (b) => {
        b.add(0x100000);
      },
    });
    const compare = DaliFrames.compare();
    let compares = 0;
    // The first COMPARE asks whether any device is left, the second is the first of the search.
    bus.intercept = (frame) =>
      sameAs(compare)(frame) && (compares += 1) === 2 ? sent(compare) : undefined;

    // The call that lost the answer may miss the gear; the next one must not.
    const answers = [bodyOf(await discover(rig))];
    answers.push(bodyOf(await discover(rig)));

    expect(answers).toContainEqual(found(0x100000));
    expect(bodyOf(await discover(rig))).toEqual(NONE);
    expect(count(bus, INITIALISE)).toBe(1);
  });
});

describe('a refused or failed discoverNextDevice', () => {
  it('[18 §12] an unknown `busIndex` is `bad-payload` before any frame', async () => {
    const { rig, bus, other } = await commissioningRig();

    expectError(await discover(rig, 2), 'bad-payload');

    expect(bus.frames()).toEqual([]);
    expect(other.frames()).toEqual([]);
  });

  describe.each([
    { name: 'INITIALISE', frame: INITIALISE },
    { name: 'RANDOMISE', frame: RANDOMISE },
    { name: 'COMPARE', frame: DaliFrames.compare() },
  ])('a failed $name', ({ frame }) => {
    it.each(FAILURES)('[18 §11] is answered as `$failure`', async ({ outcome, error }) => {
      const { rig, bus } = await commissioningRig({
        prepare: (b) => {
          b.add(9);
        },
      });
      bus.intercept = (f) => (sameAs(frame)(f) ? outcome : undefined);

      expect(await discover(rig)).toMatchObject({ ok: false, error });
    });
  });
});
