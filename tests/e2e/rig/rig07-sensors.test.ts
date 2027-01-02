/** The line of IA.01 is not confirmed yet (#353): until then its cases may be red for that alone. */
import { expect } from 'vitest';
import { z } from 'zod';

import { e2e, makeConfig } from '../harness/define.js';
import { devicesOf } from '../harness/dut-devices.js';
import { expectFresh, FRESH, readingOf } from '../harness/dut-reading.js';
import { platform } from '../harness/platform-rig.js';

const config = makeConfig({
  id: 'rig07-sensors',
  title: 'Modbus sensors',
  description: 'TH.03–TH.05 at IE.04 and every value of IA.01 are plausible and fresh',
});

/** TH.03, TH.04 and TH.05 (test-rig/01 §1.3). */
const WITH_SENSOR = ['IE.04.1W.01', 'IE.04.1W.03', 'IE.04.1W.07'] as const;
const WITHOUT_SENSOR = [
  'IE.04.1W.02',
  'IE.04.1W.04',
  'IE.04.1W.05',
  'IE.04.1W.06',
  'IE.04.1W.08',
] as const;

/**
 * Our own choice for a rig in a room. It leaves out 85 °C, which a DS18B20 holds after power-on, and
 * the −327.68 °C of a channel without a value.
 */
const ROOM_C = z.number().min(5).max(50);

/**
 * Every reading of IA.01. The ranges are those of its manual (research/matter/04 §8a.2); what has
 * no documented range says so.
 */
const AIR_READINGS = {
  'sensor.temp.01': ROOM_C,
  'sensor.humidity.01': z.number().min(0).max(90),
  // no range: it is never above the temperature
  'sensor.dewPoint.01': z.number().min(-40).max(50),
  // no range: g/m³, air at 50 °C holds at most 83
  'sensor.absHumidity.01': z.number().min(0).max(83),
  'sensor.co2.01': z.number().min(300).max(5_000),
  'sensor.vocIndex.01': z.number().min(0).max(500),
  'sensor.vocAccuracy.01': z.int().min(0).max(3),
  // no range
  'sensor.vocCo2Eq.01': z.number().positive(),
  'sensor.lux.01': z.number().min(0).max(7_500),
  'sensor.pressure.01': z.number().min(300).max(1_100),
  // no range
  'unipi.uptime.01': z.number().positive(),
} as const;

/** Its channels: the level of its LED in % (12 §11.3) and its digital output. */
const AIR_CHANNELS = {
  'unipi.ledLevel.01': z.int().min(1).max(100),
  'unipi.ro.01': z.boolean(),
} as const;

e2e(config, (test) => {
  test.for(WITH_SENSOR)(
    '[12 §11.3] %s has a sensor: it is valid, with a plausible temperature',
    async (name) => {
      const { dut, at } = await platform.getRig();

      await expect
        .poll(async () => (await readingOf(dut, `${at(name)}.valid`, z.boolean())).value, FRESH)
        .toBe(true);

      const { value } = await readingOf(dut, at(name), z.number());
      expect(ROOM_C.safeParse(value), String(value)).toMatchObject({ success: true });
    },
  );

  test('[12 §9] the temperatures of IE.04 are fresh', async () => {
    const { dut, at } = await platform.getRig();

    await expectFresh(dut, WITH_SENSOR.map(at));
  });

  test('[12 §11.3] the other five channels of IE.04 show that they have no sensor', async () => {
    const { dut, at } = await platform.getRig();
    const valid = async (name: string): Promise<boolean> =>
      (await readingOf(dut, `${at(name)}.valid`, z.boolean())).value;
    // IE.04 has measured: the channels with a sensor are valid
    for (const name of WITH_SENSOR) await expect.poll(() => valid(name), FRESH).toBe(true);
    await expectFresh(
      dut,
      WITHOUT_SENSOR.map((name) => `${at(name)}.valid`),
    );

    const states = await Promise.all(
      WITHOUT_SENSOR.map(async (name) => [name, await valid(name)] as const),
    );

    expect(Object.fromEntries(states)).toEqual(
      Object.fromEntries(WITHOUT_SENSOR.map((name) => [name, false])),
    );
  });

  test('[12 §11.3] IA.01 has these 13 values and no other', async () => {
    const { dut } = await platform.getRig();

    const tails = (await devicesOf(dut, 'AIR', 1)).map(({ tail }) => tail);

    expect(tails.toSorted()).toEqual(
      [...Object.keys(AIR_READINGS), ...Object.keys(AIR_CHANNELS)]
        .map((tail) => `1.${tail}`)
        .toSorted(),
    );
  });

  test.for(Object.entries(AIR_READINGS))(
    '[12 §11.3] IA.01: %s is plausible',
    async ([tail, plausible]) => {
      const { dut, at } = await platform.getRig();
      const address = `${at('IA.01')}.${tail}`;
      // `unreachable` until the first scan (12 §9)
      await expect
        .poll(async () => (await readingOf(dut, address, z.number())).polled.stale, FRESH)
        .toBe(false);

      const { value } = await readingOf(dut, address, z.number());

      expect(plausible.safeParse(value), String(value)).toMatchObject({ success: true });
    },
  );

  test.for(Object.entries(AIR_CHANNELS))(
    '[12 §11.3] IA.01: %s is plausible',
    async ([tail, plausible]) => {
      const { dut, at } = await platform.getRig();

      // `unreachable` until the first scan (12 §9)
      await expect
        .poll(() => dut.get(`${at('IA.01')}.${tail}`), FRESH)
        .toSatisfy((value) => plausible.safeParse(value).success);
    },
  );

  test('[12 §9] every reading of IA.01 is fresh, and its uptime rises', async () => {
    const { dut, at } = await platform.getRig();
    const addressOf = (tail: string): string => `${at('IA.01')}.${tail}`;
    const uptime = async (): Promise<number> =>
      (await readingOf(dut, addressOf('unipi.uptime.01'), z.number())).value;
    await expectFresh(dut, Object.keys(AIR_READINGS).map(addressOf));
    const before = await uptime();

    await expect.poll(uptime, FRESH).toBeGreaterThan(before);
  });
});
