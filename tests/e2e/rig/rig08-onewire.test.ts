/**
 * The 1-Wire bus of MC.02 over the real `owserver`. TH.01 and TH.02 are on it, and only the cut tells
 * which is which (test-rig/01 §2.4). The ROM ids identify the rig, so no title and no compared value
 * holds one: a sensor is named by its place in the list, 0 or 1.
 */
import { ClientError } from '@kapsle/client';
import type { Value } from '@kapsle/client';
import { afterAll, beforeAll, expect } from 'vitest';
import { z } from 'zod';

import { configText } from '../harness/base-config.js';
import { e2e, makeConfig } from '../harness/define.js';
import type { Dut } from '../harness/dut.js';
import { platform } from '../harness/platform-rig.js';

const config = makeConfig({
  id: 'rig08-onewire',
  title: '1-Wire',
  description:
    'owserver runs with our configuration on localhost only; two sensors are discovered and ' +
    'adopted; one is lost, the other goes on, and the lost one returns',
});

// the base configuration scans once a minute
platform.bringOwnConfig();

const OWSERVER_PORT = '4304';

// Our own choices, not measured: generous upper bounds (test-rig/02 §4).
const MINUTE = 60_000;
const DISCOVERY_MS = 10_000;
const SCAN_MS = 5_000;
/** One `discover`: `owserver` searches the bus. */
const SEARCH_MS = MINUTE;
const READY = { timeout: 3 * MINUTE, interval: 1_000 };
/** `owserver` and the kernel may keep a lost sensor in their lists for a while. */
const NOTICED = { timeout: 10 * MINUTE, interval: 2_000 };
/** A configuration over SSH, the restart, and the cleaning. */
const START_MS = 8 * MINUTE;
/** `adoptBoth`, both first values, and reserve. */
const ADOPT_MS = 3 * READY.timeout + 2 * MINUTE;
const OUTAGE_MS = ADOPT_MS + 4 * NOTICED.timeout + 2 * READY.timeout;

/** °C in a room. 85, what a DS18B20 gives before its first conversion, is outside. */
const isPlausible = (value: number): boolean => value >= 5 && value <= 45;

/** Runs a command that must succeed. */
async function output(dut: Dut, command: string): Promise<string> {
  const result = await dut.run(command);
  if (!result.ok) throw new Error(`${command}: ${JSON.stringify(result)}`);
  return result.stdout.trim();
}

/** The main process of a unit; 0 when there is none. */
const mainPid = async (dut: Dut, unit: 'kapsle' | 'owserver'): Promise<number> =>
  Number(await output(dut, `systemctl show --property=MainPID --value ${unit}.service`));

/** `owserver` may start only with the first connection to its socket. */
async function owserverPid(dut: Dut): Promise<number> {
  await expect.poll(() => mainPid(dut, 'owserver'), READY).toBeGreaterThan(0);
  return mainPid(dut, 'owserver');
}

const candidates = z.array(
  z.looseObject({
    romId: z.string(),
    familyCode: z.string(),
    present: z.boolean(),
    adopted: z.boolean(),
    definition: z.looseObject({ id: z.string() }).optional(),
  }),
);
type Candidate = z.infer<typeof candidates>[number];

/** The thermometers in the answer of `discover`, in the order of their ROM ids. */
async function thermometers(dut: Dut): Promise<readonly Candidate[]> {
  const found = candidates.parse(await dut.call('OW1:discover', undefined, SEARCH_MS));
  return found
    .filter(({ familyCode }) => familyCode === '28')
    .sort((a, b) => a.romId.localeCompare(b.romId));
}

/** Waits until `discover` sees both on the bus; the list has no other thermometer. */
async function bothPresent(dut: Dut): Promise<readonly Candidate[]> {
  let found: readonly Candidate[] = [];
  const present = async (): Promise<readonly boolean[]> => {
    found = await thermometers(dut);
    return found.map((sensor) => sensor.present);
  };
  await expect.poll(present, READY).toEqual([true, true]);
  return found;
}

const refs = z.array(z.looseObject({ id: z.string() }));

/** From the list of the driver, without a scan: it answers also while `owserver` is down (16 §5.1). */
async function removeAdopted(dut: Dut): Promise<void> {
  const payload = { type: 'onewire.candidate', filter: { adopted: true } };
  for (const { id } of refs.parse(await dut.call('OW1:$refs', payload))) {
    await dut.call('OW1:remove', { romId: id });
  }
}

/** Both ROM ids: their places are the names of the sensors. */
type Sensors = readonly [string, string];

/** Both sensors adopted, whatever the case before left. */
async function adoptBoth(dut: Dut): Promise<Sensors> {
  await removeAdopted(dut);
  const [first, second] = await bothPresent(dut);
  if (first === undefined || second === undefined) throw new Error('fewer than two sensors');
  const sensors: Sensors = [first.romId, second.romId];
  for (const romId of sensors) await dut.call('OW1:store', { romId });
  return sensors;
}

const reading = z.looseObject({
  value: z.number(),
  // a time is epoch seconds on the wire
  polled: z.looseObject({ readAt: z.number(), stale: z.boolean() }),
});

/** Waits for a plausible value that is not stale and was read after `after`; gives its `readAt`. */
async function freshReading(
  dut: Dut,
  romId: string,
  sensor: string,
  { after = 0, limit = READY } = {},
): Promise<number> {
  let readAt = 0;
  const state = async () => {
    const { value, polled } = reading.parse(await dut.get(`OW1:${romId}`));
    readAt = polled.readAt;
    return {
      isPlausible: isPlausible(value),
      isStale: polled.stale,
      isNew: polled.readAt > after,
    };
  };
  await expect
    .poll(state, { ...limit, message: sensor })
    .toEqual({ isPlausible: true, isStale: false, isNew: true });
  return readAt;
}

/** The places of the sensors in `$unreachable`. */
async function unreachable(dut: Dut, sensors: Sensors): Promise<readonly number[]> {
  const tails = z.array(z.string()).parse(await dut.get('OW1:$unreachable'));
  return [0, 1].filter((place) => tails.includes(sensors[place] ?? ''));
}

/** The kind of the error of a `GET`; `answered` when there is none. */
async function refusalOf(dut: Dut, romId: string): Promise<string> {
  try {
    await dut.get(`OW1:${romId}`);
    return 'answered';
  } catch (error) {
    if (error instanceof ClientError) return error.error.kind;
    throw error;
  }
}

const LOOPBACK = /^(?:127\.\d+\.\d+\.\d+(?:%lo)?|\[::1\]|\[::ffff:127\.\d+\.\d+\.\d+\])$/;

const driverEntry = z.record(z.string(), z.json());

e2e(config, (test) => {
  beforeAll(async () => {
    const { rig, dut, baseConfig } = await platform.getRig();
    await rig.power('TH.02', true);
    const onewire: Value = {
      ...driverEntry.parse(baseConfig.drivers['OW1']),
      discovery: { intervalMs: DISCOVERY_MS },
      scan: { intervalMs: SCAN_MS },
    };
    await dut.writeConfig(
      configText({ ...baseConfig, drivers: { ...baseConfig.drivers, OW1: onewire } }),
    );
    await dut.restart();
    // the API may answer before the driver does; a failed run may have left adopted sensors
    await expect.poll(() => removeAdopted(dut).then(() => 'clean'), READY).toBe('clean');
  }, START_MS);

  // also after a failed case
  afterAll(async () => {
    const { rig, dut } = await platform.getRig();
    await rig.power('TH.02', true);
    await removeAdopted(dut);
  });

  test('[basics/01 §3.3.2] `owserver` runs with `/etc/kapsle/owserver.conf`', async () => {
    const { dut } = await platform.getRig();

    const pid = await owserverPid(dut);

    const args = (await output(dut, `ps -o args= -p ${String(pid)}`)).split(/\s+/);
    expect(args[args.indexOf('-c') + 1]).toBe('/etc/kapsle/owserver.conf');
  });

  test('[basics/01 §3.3.2] `owserver` listens on localhost only', async () => {
    const { dut } = await platform.getRig();
    await owserverPid(dut);

    // State Recv-Q Send-Q Local-Address:Port Peer-Address:Port Process
    const sockets = (await output(dut, 'ss -H -t -l -n -p')).split('\n').map((line) => {
      const local = line.trim().split(/\s+/)[3] ?? '';
      const colon = local.lastIndexOf(':');
      return { line, address: local.slice(0, colon), port: local.slice(colon + 1) };
    });
    // systemd may hold the socket for it, so the port counts too
    const listeners = sockets.filter(
      ({ line, port }) => port === OWSERVER_PORT || line.includes('"owserver"'),
    );

    expect(listeners.map(({ port }) => port)).toContain(OWSERVER_PORT);
    expect(listeners.filter(({ address }) => !LOOPBACK.test(address))).toEqual([]);
  });

  test('[16 §8] `$health` is `ok` while `owserver` answers', async () => {
    const { dut } = await platform.getRig();
    const state = async (): Promise<string> =>
      z.looseObject({ state: z.string() }).parse(await dut.get('OW1:$health')).state;

    await expect.poll(state, READY).toBe('ok');
  });

  test(
    '[16 §5.1] `discover` lists exactly two thermometers, with their definition, not adopted',
    { timeout: ADOPT_MS },
    async () => {
      const { dut } = await platform.getRig();
      await removeAdopted(dut);

      const found = await bothPresent(dut);

      const shown = found.map(({ romId, adopted, definition }) => ({
        // 14 upper-case hex digits, the family first (16 §5)
        isRomId: /^28[0-9A-F]{12}$/.test(romId),
        adopted,
        definition: definition?.id,
      }));
      const expected = { isRomId: true, adopted: false, definition: 'onewire/dallas/ds18b20' };
      expect(shown).toEqual([expected, expected]);
      expect(new Set(found.map(({ romId }) => romId)).size).toBe(2);
    },
  );

  test(
    '[16 §5] `store` adopts both sensors; [16 §7] each gives a plausible temperature, not stale',
    { timeout: ADOPT_MS },
    async () => {
      const { dut } = await platform.getRig();

      const sensors = await adoptBoth(dut);

      const found = await thermometers(dut);
      expect(found.map(({ adopted }) => adopted)).toEqual([true, true]);
      for (const [place, romId] of sensors.entries()) {
        await freshReading(dut, romId, `sensor ${String(place)}`);
      }
    },
  );

  test(
    '[16 §5] `remove` of both: none is adopted, and the address of each is unknown',
    { timeout: ADOPT_MS },
    async () => {
      const { dut } = await platform.getRig();
      const sensors = await adoptBoth(dut);
      for (const [place, romId] of sensors.entries()) {
        await freshReading(dut, romId, `sensor ${String(place)}`);
      }

      for (const romId of sensors) await dut.call('OW1:remove', { romId });

      for (const romId of sensors) expect(await refusalOf(dut, romId)).toBe('unknown-address');
      const found = await bothPresent(dut);
      expect(found.map(({ adopted }) => adopted)).toEqual([false, false]);
    },
  );

  // One case, since each part starts from the end of the one before.
  test(
    '[16 §8] TH.02 lost is `unreachable`, and [16 §7] TH.01 goes on with fresh values; ' +
      '[16 §5.1] `discover` lists TH.02 as not present; [16 §8] it returns without a restart',
    { timeout: OUTAGE_MS },
    async ({ onTestFinished }) => {
      const { rig, dut } = await platform.getRig();
      onTestFinished(() => rig.power('TH.02', true));
      const sensors = await adoptBoth(dut);
      const lastReadAt = [
        await freshReading(dut, sensors[0], 'sensor 0'),
        await freshReading(dut, sensors[1], 'sensor 1'),
      ];
      expect(await unreachable(dut, sensors)).toEqual([]);
      const before = { kapsle: await mainPid(dut, 'kapsle'), owserver: await owserverPid(dut) };
      expect(before.kapsle).toBeGreaterThan(0);

      await rig.power('TH.02', false);

      let lost: readonly number[] = [];
      const lostCount = async (): Promise<number> => {
        lost = await unreachable(dut, sensors);
        return lost.length;
      };
      await expect.poll(lostCount, NOTICED).toBe(1);
      const place = lost[0] === 0 ? 0 : 1;
      const th02 = sensors[place];
      const th01 = sensors[place === 0 ? 1 : 0];
      expect(await refusalOf(dut, th02)).toBe('unreachable');

      const meanwhile = reading.parse(await dut.get(`OW1:${th01}`)).polled.readAt;
      const goesOn = await freshReading(dut, th01, 'TH.01', { after: meanwhile });
      expect(await unreachable(dut, sensors)).toEqual([place]);

      const listed = async () => {
        const found = await thermometers(dut);
        const stateOf = (id: string) => {
          const sensor = found.find(({ romId }) => romId === id);
          return { present: sensor?.present, adopted: sensor?.adopted };
        };
        return { th01: stateOf(th01), th02: stateOf(th02) };
      };
      await expect.poll(listed, NOTICED).toEqual({
        th01: { present: true, adopted: true },
        th02: { present: false, adopted: true },
      });
      await freshReading(dut, th01, 'TH.01', { after: goesOn });
      expect(await unreachable(dut, sensors)).toEqual([place]);

      await rig.power('TH.02', true);

      await expect.poll(() => unreachable(dut, sensors), NOTICED).toEqual([]);
      await freshReading(dut, th02, 'TH.02', { after: lastReadAt[place] ?? 0, limit: NOTICED });
      expect({
        kapsle: await mainPid(dut, 'kapsle'),
        owserver: await mainPid(dut, 'owserver'),
      }).toEqual(before);
    },
  );
});
