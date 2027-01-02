/**
 * Every case cuts the power itself and gives it back, so none depends on the one before. The rows
 * of IA.01 are cases of their own: its line is not confirmed yet (#353).
 */
import { ClientError } from '@kapsle/client';
import type { Value } from '@kapsle/client';
import type { Name } from '@kapsle/rig';
import { expect, onTestFinished } from 'vitest';
import { z } from 'zod';

import { e2e, makeConfig } from '../harness/define.js';
import { devicesOf } from '../harness/dut-devices.js';
import { expectFresh, FRESH, readingOf } from '../harness/dut-reading.js';
import { platform, type RigBench } from '../harness/platform-rig.js';

const config = makeConfig({
  id: 'rig06-extension-lost',
  title: 'A lost extension',
  description:
    'IE.02 or IE.03 without power is in `$unreachable`, the others go on, and it comes back ' +
    'without a restart',
});

/** The number of a component is its Modbus unit (test-rig/01 §1.1). */
const UNITS = { 'IE.02': 2, 'IE.03': 3 } as const;
/** Lost, and the one that goes on. */
const CASES = [
  ['IE.02', 'IE.03'],
  ['IE.03', 'IE.02'],
] as const;
type Extension = keyof typeof UNITS;

/** TH.03 (test-rig/01 §1.3). */
const TEMPERATURE = 'IE.04.1W.01';
/** More than two probes of the lost unit, one every 5 s (11 §4). */
const WATCH_S = 12;

/** The tails on `$unreachable` of `EXT`. */
const unreachable = async ({ dut }: RigBench): Promise<readonly string[]> =>
  z.array(z.string()).parse(await dut.get('EXT:$unreachable'));

const isOf = (tail: string, extension: Extension): boolean =>
  tail.startsWith(`${String(UNITS[extension])}.`);

const tailsOf = async ({ dut }: RigBench, extension: Extension): Promise<readonly string[]> =>
  (await devicesOf(dut, 'EXT', UNITS[extension])).map(({ tail }) => tail).toSorted();

/** An end of this extension that the host drives or watches. */
function endOf({ rig }: RigBench, signal: 'DI' | 'RO', extension: Extension): Name {
  const [end] = rig.ends(signal, extension);
  if (end === undefined) throw new Error(`${extension} has no wired ${signal}`);
  return end;
}

const expectBack = (bench: RigBench, extension: Extension): Promise<void> =>
  expect
    .poll(async () => (await unreachable(bench)).filter((tail) => isOf(tail, extension)), {
      ...FRESH,
      message: `${extension} on $unreachable`,
    })
    .toEqual([]);

/** Both extensions answer, whatever the case before left. */
async function bothUp(): Promise<RigBench> {
  const bench = await platform.getRig();
  for (const extension of ['IE.02', 'IE.03'] as const) await bench.rig.power(extension, true);
  for (const extension of ['IE.02', 'IE.03'] as const) await expectBack(bench, extension);
  return bench;
}

/** Cuts the power, until the test ends at the latest. */
async function cutPower({ rig }: RigBench, extension: Extension): Promise<void> {
  onTestFinished(() => rig.power(extension, true));
  await rig.power(extension, false);
}

const expectLost = async (bench: RigBench, extension: Extension): Promise<void> => {
  const tails = await tailsOf(bench, extension);
  await expect
    .poll(
      async () => (await unreachable(bench)).filter((tail) => isOf(tail, extension)).toSorted(),
      {
        ...FRESH,
        message: `${extension} on $unreachable`,
      },
    )
    .toEqual(tails);
};

/** A bench with this extension lost. */
async function without(extension: Extension): Promise<RigBench> {
  const bench = await bothUp();
  await cutPower(bench, extension);
  await expectLost(bench, extension);
  return bench;
}

/** The kind of the error, `undefined` when the API answers with a value. */
async function errorKind(answer: Promise<Value>): Promise<string | undefined> {
  try {
    await answer;
    return undefined;
  } catch (error) {
    if (error instanceof ClientError) return error.error.kind;
    throw error;
  }
}

/** The relay switches its wire, on and off. */
async function expectSwitches({ rig, dut, at }: RigBench, relay: Name): Promise<void> {
  for (const on of [false, true, false]) {
    await dut.set(at(relay), on);
    await expect.poll(() => rig.read(relay), { ...FRESH, message: relay }).toBe(on);
  }
}

/** The process of the daemon; it does not show a restart of a driver worker alone. */
async function mainPid({ dut }: RigBench): Promise<number> {
  const result = await dut.run('systemctl show --property=MainPID --value kapsle');
  if (!result.ok) throw new Error(JSON.stringify(result));
  return Number(result.stdout.trim());
}

e2e(config, (test) => {
  test.for(CASES)(
    '[09 §3.15] without power every device of %s is on `$unreachable`, but not its type info',
    async ([lost]) => {
      const bench = await bothUp();
      await cutPower(bench, lost);

      // `devicesOf` leaves `typeInfo` out, so the list must not have it
      await expectLost(bench, lost);

      const typeInfo = await bench.dut.get(`EXT:${String(UNITS[lost])}.typeInfo`);
      expect(typeInfo).toMatchObject({ vendor: 'unipi' });
    },
  );

  test.for(CASES)(
    '[09 §3.15] while %s is lost, no device of another unit is on `$unreachable`',
    async ([lost]) => {
      const bench = await bothUp();
      const { dut, at } = bench;
      const readAt = async (): Promise<number> =>
        (await readingOf(dut, at(TEMPERATURE), z.number())).polled.readAt;
      let start: number | undefined;
      const poll = { ...FRESH, message: `${at(TEMPERATURE)} is scanned` };
      await expect.poll(async () => (start = await readAt()), poll).toBeGreaterThan(0);
      const seen = new Set<string>();

      await cutPower(bench, lost);
      await expect
        .poll(async () => {
          for (const tail of await unreachable(bench)) seen.add(tail);
          return (await readAt()) - (start ?? 0);
        }, poll)
        .toBeGreaterThan(WATCH_S);

      // it was lost in this time
      expect([...seen]).toEqual(expect.arrayContaining([...(await tailsOf(bench, lost))]));
      expect([...seen].filter((tail) => !isOf(tail, lost))).toEqual([]);
    },
  );

  test.for(CASES)(
    '[09 §3.15] a relay of the lost %s answers `unreachable` to GET and SET',
    async ([lost]) => {
      const bench = await without(lost);
      const { dut, at } = bench;
      const relay = at(endOf(bench, 'RO', lost));

      expect(await errorKind(dut.get(relay))).toBe('unreachable');
      // a SET that is the one probe of every 5 s goes on the wire and answers `timeout` (11 §4)
      await expect.poll(() => errorKind(dut.set(relay, false)), FRESH).toBe('unreachable');
    },
  );

  test.for(CASES)(
    '[09 §3.15] an input of the lost %s still answers, and is stale',
    async ([lost]) => {
      const bench = await without(lost);
      const input = bench.at(endOf(bench, 'DI', lost));

      const reading = await readingOf(bench.dut, input, z.boolean());

      expect(reading.polled.stale).toBe(true);
    },
  );

  test.for(CASES)(
    '[11 §4] while %s is lost, %s goes on: an input is fresh and a relay switches its wire',
    async ([lost, other]) => {
      const bench = await without(lost);

      await expectFresh(bench.dut, [bench.at(endOf(bench, 'DI', other))]);
      await expectSwitches(bench, endOf(bench, 'RO', other));

      await expectLost(bench, lost);
    },
  );

  test.for(CASES)(
    '[11 §4] while %s is lost, IE.04 on the same line goes on with fresh values',
    async ([lost]) => {
      const bench = await without(lost);

      await expectFresh(bench.dut, [bench.at(TEMPERATURE)]);

      await expectLost(bench, lost);
    },
  );

  test.for(CASES)(
    '[test-rig/02 §4.1] while %s is lost, IA.01 on the other line goes on with fresh values',
    async ([lost]) => {
      const bench = await without(lost);

      await expectFresh(bench.dut, [`${bench.at('IA.01')}.sensor.temp.01`]);

      await expectLost(bench, lost);
    },
  );

  test.for(CASES)(
    '[test-rig/02 §4.1] with power again %s is back, without a restart',
    async ([lost]) => {
      const bench = await bothUp();
      const before = await mainPid(bench);
      expect(before).toBeGreaterThan(0);
      await cutPower(bench, lost);
      await expectLost(bench, lost);

      await bench.rig.power(lost, true);

      await expectBack(bench, lost);
      await expectFresh(
        bench.dut,
        bench.rig.ends('DI', lost).map((input) => bench.at(input)),
      );
      await expectSwitches(bench, endOf(bench, 'RO', lost));
      expect(await mainPid(bench)).toBe(before);
    },
  );
});
