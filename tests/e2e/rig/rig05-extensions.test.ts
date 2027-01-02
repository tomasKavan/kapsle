/** The analog ends of IE.02 are in `rig04` (test-rig/02 §4.1). */
import type { Name } from '@kapsle/rig';
import { expect } from 'vitest';
import { z } from 'zod';

import { e2e, makeConfig } from '../harness/define.js';
import { devicesOf } from '../harness/dut-devices.js';
import { expectFresh, FRESH, readingOf } from '../harness/dut-reading.js';
import { platform } from '../harness/platform-rig.js';

const config = makeConfig({
  id: 'rig05-extensions',
  title: 'Extensions',
  description: 'Each input, relay and digital loop of IE.02 and IE.03 switches its own wire only',
});

/** The number of a component is its Modbus unit (test-rig/01 §1.1). */
const EXTENSIONS = { 'IE.02': 2, 'IE.03': 3 } as const;
type Extension = keyof typeof EXTENSIONS;
const NAMES = ['IE.02', 'IE.03'] as const;

/** Every wire of both extensions is off, and the DUT has seen it. */
async function allOff() {
  const { rig, dut, at } = await platform.getRig();
  const driven = NAMES.flatMap((name) => rig.ends('DI', name));
  const watched = NAMES.flatMap((name) => rig.ends('RO', name));
  const loops = rig
    .loops()
    .filter(({ from }) => NAMES.some((name) => from.startsWith(`${name}.RO.`)));
  const ofUnits = await Promise.all(
    Object.values(EXTENSIONS).map((unit) => devicesOf(dut, 'EXT', unit)),
  );
  const inputs = ofUnits
    .flat()
    .filter(({ kind }) => kind === 'unipi.di')
    .map(({ tail }) => `EXT:${tail}`);

  const readInput = async (address: string): Promise<boolean> =>
    (await readingOf(dut, address, z.boolean())).value;
  const follows = (address: string, value: boolean): Promise<void> =>
    expect.poll(() => readInput(address), { ...FRESH, message: address }).toBe(value);
  // `unreachable` until the handshake of the unit has passed (15 §9)
  const switchRelay = (relay: Name, on: boolean): Promise<void> =>
    expect
      .poll(() => dut.set(at(relay), on).then(() => true), { ...FRESH, message: relay })
      .toBe(true);
  /** All inputs of both units, each from a scan after this call. */
  const inputStates = async (): Promise<Record<string, boolean>> => {
    await expectFresh(dut, inputs);
    return Object.fromEntries(
      await Promise.all(
        inputs.map(async (address) => [address, await readInput(address)] as const),
      ),
    );
  };
  /** Every wire the host watches, those of the controller too, and all inputs of both units. */
  const allStates = async (): Promise<Record<string, boolean | number>> => {
    // the inputs first: their new scan gives a second relay the time to move
    const states: Record<string, boolean | number> = await inputStates();
    for (const relay of [...rig.ends('RO'), ...watched]) states[relay] = await rig.read(relay);
    return states;
  };

  for (const input of driven) await rig.drive(input, false);
  for (const relay of [...watched, ...loops.map(({ from }) => from)]) {
    await switchRelay(relay, false);
  }
  for (const input of [...driven, ...loops.map(({ to }) => to)]) await follows(at(input), false);
  for (const relay of watched) await expect.poll(() => rig.read(relay), FRESH).toBe(false);

  return { rig, at, driven, loops, inputs, follows, switchRelay, inputStates, allStates };
}

const loopsOf = <T extends { readonly from: Name }>(loops: readonly T[], name: Extension) =>
  loops.filter(({ from }) => from.startsWith(`${name}.`));

e2e(config, (test) => {
  test.for(NAMES)(
    '[test-rig/02 §4.1] each driven input of %s follows its wire, and no other input changes',
    async (name) => {
      const { rig, at, follows, inputStates } = await allOff();
      const own = rig.ends('DI', name);
      expect(own).not.toEqual([]);
      const before = await inputStates();

      for (const input of own) {
        await rig.drive(input, true);
        await follows(at(input), true);
        expect(await inputStates(), `${input} on`).toEqual({ ...before, [at(input)]: true });

        await rig.drive(input, false);
        await follows(at(input), false);
        expect(await inputStates(), `${input} off`).toEqual(before);
      }
    },
  );

  test('[test-rig/01 §2.3] an input in no wire and no loop reads 0, also while all others are on', async () => {
    const { rig, at, driven, loops, inputs, follows, switchRelay, inputStates } = await allOff();
    const wired = [...driven, ...loops.map(({ to }) => to)].map((input) => at(input));
    const unwired = inputs.filter((address) => !wired.includes(address));
    expect(unwired).not.toEqual([]);

    for (const input of driven) await rig.drive(input, true);
    for (const { from } of loops) await switchRelay(from, true);
    for (const address of wired) await follows(address, true);

    const states = await inputStates();
    expect(unwired.filter((address) => states[address] !== false)).toEqual([]);
  });

  test.for(NAMES)(
    '[test-rig/02 §4.1] each watched relay of %s switches its own wire, and no other wire or input',
    async (name) => {
      const { rig, switchRelay, allStates } = await allOff();
      const own = rig.ends('RO', name);
      expect(own).not.toEqual([]);
      const before = await allStates();

      for (const relay of own) {
        await switchRelay(relay, true);
        await expect.poll(() => rig.read(relay), { ...FRESH, message: relay }).toBe(true);
        expect(await allStates(), `${relay} on`).toEqual({ ...before, [relay]: true });

        await switchRelay(relay, false);
        await expect.poll(() => rig.read(relay), { ...FRESH, message: relay }).toBe(false);
        expect(await allStates(), `${relay} off`).toEqual(before);
      }
    },
  );

  test.for(NAMES)(
    '[test-rig/02 §4.1] each digital loop of %s closes and opens, and no other wire or input changes',
    async (name) => {
      const { at, loops, follows, switchRelay, allStates } = await allOff();
      const own = loopsOf(loops, name);
      expect(own).not.toEqual([]);
      const before = await allStates();

      for (const { from, to } of own) {
        await switchRelay(from, true);
        await follows(at(to), true);
        expect(await allStates(), `${from} on`).toEqual({ ...before, [at(to)]: true });

        await switchRelay(from, false);
        await follows(at(to), false);
        expect(await allStates(), `${from} off`).toEqual(before);
      }
    },
  );
});
