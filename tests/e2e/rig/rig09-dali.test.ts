/**
 * The DALI bus of MC.02, once with each of its two controllers. Three gears are on it: DL.02 is two
 * of them, one per white, and DL.03 is the third (test-rig/01 §2.4). Commissioning does not tell
 * which is which, so what holds for the two whites is shown for every pair of gears.
 */
import type { Value } from '@kapsle/client';
import type { DaliController } from '@kapsle/rig';
import { afterAll, beforeAll, describe, expect } from 'vitest';
import { z } from 'zod';

import { configText } from '../harness/base-config.js';
import { e2e, makeConfig } from '../harness/define.js';
import type { Dut } from '../harness/dut.js';
import { platform } from '../harness/platform-rig.js';

const config = makeConfig({
  id: 'rig09-dali',
  title: 'DALI',
  description:
    'With DL.01 over RS232 and with DL.04 over TCP: commissioning from zero, levels, groups, ' +
    'and the loss of the bus supply',
});

// each controller needs its own `transport`
platform.bringOwnConfig();

const CONTROLLERS: readonly (readonly [controller: DaliController, line: string])[] = [
  ['DL.01', 'RS232'],
  ['DL.04', 'TCP'],
];

/** The short addresses the test gives, in the order the gears are found. */
const GEARS = [0, 1, 2] as const;
/** More than there are gears: a search that never ends with `none` must end here. */
const MAX_SEARCHES = 6;

/** Each pair of gears has a group of its own. */
const PAIRS = [
  { group: 0, members: [0, 1] },
  { group: 1, members: [0, 2] },
  { group: 2, members: [1, 2] },
] as const;

/** QUERY ACTUAL LEVEL of IEC 62386-102; written here, so that the driver does not check itself. */
const QUERY_ACTUAL_LEVEL = 0xa0;

// Our own choices, not measured: generous upper bounds (test-rig/02 §4).
const MINUTE = 60_000;
/** One search is about 100 frames, each of at most 500 ms (18 §6.1). */
const SEARCH_MS = 2 * MINUTE;
/** A configuration over SSH, and the restart. */
const CONNECT_MS = 6 * MINUTE;
const COMMISSION_MS = MAX_SEARCHES * SEARCH_MS + 3 * MINUTE;
const READY = { timeout: 2 * MINUTE, interval: 1_000 };
/** The longest fade of a gear is about 90 s. */
const FADED = { timeout: 2 * MINUTE, interval: 500 };
/**
 * The health may follow only with the next frame (18 §6.2). The driver sends one by itself every
 * 5 minutes, to a saved gear (18 §10).
 */
const NEXT_POLL = { timeout: 7 * MINUTE, interval: 1_000 };
const OUTAGE_MS = 2 * NEXT_POLL.timeout + 3 * FADED.timeout + READY.timeout;
/** One fade before each pair and one after it. */
const GROUPS_MS = 2 * PAIRS.length * FADED.timeout + 2 * MINUTE;

const gearAt = (gear: number): string => `DALI1:bus.0.gear.${String(gear)}`;

/** Runs a command that must succeed. */
async function output(dut: Dut, command: string): Promise<string> {
  const result = await dut.run(command);
  if (!result.ok) throw new Error(`${command}: ${JSON.stringify(result)}`);
  return result.stdout.trim();
}

/** The process of the daemon; 0 when there is none. */
const mainPid = async (dut: Dut): Promise<number> =>
  Number(await output(dut, 'systemctl show --property=MainPID --value kapsle'));

/** DL.04 is no DUT, so `rig.yaml` does not have it: the network of MC.02, last number 4 (test-rig/01 §1.1). */
async function hostOfDl04(dut: Dut): Promise<string> {
  // client address, client port, server address, server port
  const connection = await output(dut, 'echo "$SSH_CONNECTION"');
  const network = /^\S+ \d+ (?<network>\d+\.\d+\.\d+)\.\d+ \d+$/.exec(connection)?.groups?.[
    'network'
  ];
  if (network === undefined) throw new Error(`no IPv4 address of MC.02 in '${connection}'`);
  return `${network}.4`;
}

const driverEntry = z.record(z.string(), z.json());

/** Moves the bus to this controller, and restarts `kapsle` with the configuration that names it. */
async function connect(controller: DaliController): Promise<void> {
  const { rig, dut, baseConfig } = await platform.getRig();
  await rig.power('PS.04', true);
  await rig.dali(controller);

  // the base configuration names DL.01
  let dali: Value = driverEntry.parse(baseConfig.drivers['DALI1']);
  if (controller === 'DL.04') {
    const line = { kind: 'tcp', host: await hostOfDl04(dut), port: 23 };
    dali = { ...dali, transport: { kind: 'line', line } };
  }
  await dut.writeConfig(
    configText({ ...baseConfig, drivers: { ...baseConfig.drivers, DALI1: dali } }),
  );
  await dut.restart();
}

/** Also those of a run that failed: their records would be pushed to the new gears. */
async function removeGears(dut: Dut): Promise<void> {
  for (let shortAddr = 0; shortAddr < MAX_SEARCHES; shortAddr += 1) {
    await dut.call('DALI1:commissioning.removeGear', { busIndex: 0, shortAddr });
  }
}

const discovered = z.discriminatedUnion('outcome', [
  z.looseObject({ outcome: z.literal('found'), randomAddress: z.number() }),
  z.looseObject({ outcome: z.literal('none') }),
]);
type Discovered = z.infer<typeof discovered>;

/** From zero: every gear found gets the next short address and is saved. Gives every answer. */
async function commission(dut: Dut): Promise<readonly Discovered[]> {
  await removeGears(dut);
  await dut.call('DALI1:commissioning.freeAllShortAddresses', { busIndex: 0 });

  const answers: Discovered[] = [];
  for (let addr = 0; addr < MAX_SEARCHES; addr += 1) {
    const answer = discovered.parse(
      await dut.call('DALI1:commissioning.discoverNextDevice', { busIndex: 0 }, SEARCH_MS),
    );
    answers.push(answer);
    if (answer.outcome === 'none') break;
    await dut.call('DALI1:commissioning.setShortAddress', { busIndex: 0, addr });
    await dut.call('DALI1:commissioning.saveDevice', { busIndex: 0, shortAddr: addr });
  }
  return answers;
}

const health = z.looseObject({ state: z.enum(['ok', 'degraded', 'offline']) });

const healthState = async (dut: Dut): Promise<string> =>
  health.parse(await dut.get('DALI1:$health')).state;

const transaction = z.looseObject({
  backward: z.looseObject({ garbled: z.boolean(), value: z.number().optional() }).optional(),
});

/**
 * What the gears themselves answer: a `GET` after a `SET` comes from the cache (18 §10). `undefined`
 * for a gear that is silent, or whose answer is garbled.
 */
async function actualLevels(dut: Dut): Promise<readonly (number | undefined)[]> {
  const levels: (number | undefined)[] = [];
  for (const gear of GEARS) {
    const answer = await dut.call('DALI1:bus.0.raw.send', {
      // a command to a short address: 0AAAAAA1
      addressByte: (gear << 1) | 1,
      dataByte: QUERY_ACTUAL_LEVEL,
      sendTwice: false,
    });
    levels.push(transaction.parse(answer).backward?.value);
  }
  return levels;
}

type Levels = readonly [number, number, number];

/** Sets each gear by its own address, and waits until each answers its level. */
async function bringTo(dut: Dut, levels: Levels): Promise<void> {
  for (const gear of GEARS) await dut.set(gearAt(gear), { intensity: levels[gear] });
  await expect.poll(() => actualLevels(dut), FADED).toEqual(levels);
}

e2e(config, (test) => {
  // `%s`: the form `$controller` would put quotes around the name
  describe.each(CONTROLLERS)('%s over %s', (controller) => {
    beforeAll(() => connect(controller), CONNECT_MS);

    test('[18 §6] the controller answers: `$health` is `ok`', async () => {
      const { dut } = await platform.getRig();

      await expect.poll(() => healthState(dut), READY).toBe('ok');
    });

    describe('commissioned from zero', () => {
      let answers: readonly Discovered[] = [];

      beforeAll(async () => {
        const { dut } = await platform.getRig();
        answers = await commission(dut);
      }, COMMISSION_MS);

      // the next controller, and the next file, start without them
      afterAll(async () => {
        const { dut } = await platform.getRig();
        await removeGears(dut);
      });

      test('[18 §11] commissioning finds exactly three gears, then `none`', () => {
        expect(answers.map(({ outcome }) => outcome)).toEqual(['found', 'found', 'found', 'none']);
        const addresses = answers.flatMap((answer) =>
          answer.outcome === 'found' ? [answer.randomAddress] : [],
        );
        expect(new Set(addresses).size).toBe(GEARS.length);
      });

      test('[18 §11] each gear has its short address and is saved: a restart keeps it', async () => {
        const { dut } = await platform.getRig();

        await dut.restart();

        for (const gear of GEARS) {
          // it has a value from the start, unlike the level
          const dimming = (): Promise<Value> => dut.get(`${gearAt(gear)}.dimming`);
          await expect.poll(dimming, { ...READY, message: gearAt(gear) }).toBe('none');
        }
        // each answers at its own address: two gears at one would be garbled or leave one silent
        const answering = async (): Promise<readonly boolean[]> =>
          (await actualLevels(dut)).map((level) => level !== undefined);
        await expect.poll(answering, READY).toEqual(GEARS.map(() => true));
      });

      test(
        '[18 §9.2] each gear takes a level of its own, and answers it itself',
        { timeout: 2 * FADED.timeout + MINUTE },
        async () => {
          const { dut } = await platform.getRig();
          await bringTo(dut, [200, 200, 200]);

          await bringTo(dut, [254, 220, 185]);
        },
      );

      test(
        '[18 §9.2] intensity 0 is off: each gear itself answers 0',
        { timeout: 2 * FADED.timeout + MINUTE },
        async () => {
          const { dut } = await platform.getRig();
          await bringTo(dut, [200, 200, 200]);

          await bringTo(dut, [0, 0, 0]);
        },
      );

      // One of the pairs is the two whites of DL.02.
      test(
        '[18 §9.4] any two gears dim as one group, and the third keeps its level',
        { timeout: GROUPS_MS },
        async () => {
          const { dut } = await platform.getRig();
          for (const gear of GEARS) {
            const groups = PAIRS.filter(({ members }) => members.some((member) => member === gear));
            await dut.set(
              `${gearAt(gear)}.groups`,
              groups.map(({ group }) => group),
            );
          }

          for (const { group, members } of PAIRS) {
            await bringTo(dut, [200, 200, 200]);

            await dut.set(`DALI1:bus.0.group.${String(group)}`, { intensity: 240 });

            const expected = GEARS.map((gear) =>
              members.some((member) => member === gear) ? 240 : 200,
            );
            await expect
              .poll(() => actualLevels(dut), { ...FADED, message: `gears ${members.join(', ')}` })
              .toEqual(expected);
          }
        },
      );

      // One case, since each part starts from the end of the one before. It sends no frame while it
      // waits for the health: the driver must notice by itself.
      test(
        '[18 §7.2] without the bus supply `$health` is not `ok`; [18 §6.2] with it `ok` again, ' +
          'without a restart; [18 §8] then each gear takes a level again',
        { timeout: OUTAGE_MS },
        async ({ onTestFinished }) => {
          const { rig, dut } = await platform.getRig();
          onTestFinished(() => rig.power('PS.04', true));
          await bringTo(dut, [200, 200, 200]);
          await expect.poll(() => healthState(dut), READY).toBe('ok');
          const before = await mainPid(dut);
          expect(before).toBeGreaterThan(0);

          await rig.power('PS.04', false);

          await expect.poll(() => healthState(dut), NEXT_POLL).not.toBe('ok');

          await rig.power('PS.04', true);

          await expect.poll(() => healthState(dut), NEXT_POLL).toBe('ok');
          expect(await mainPid(dut)).toBe(before);
          await bringTo(dut, [185, 254, 220]);
        },
      );
    });
  });
});
