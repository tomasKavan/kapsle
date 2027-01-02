/** Every analog wire and loop of the DUT; on MC.02 also those of IE.02 (test-rig/01 §2.3). */
import type { Name } from '@kapsle/rig';
import { afterEach, beforeEach, expect, inject } from 'vitest';
import { z } from 'zod';

import { e2e, makeConfig } from '../harness/define.js';
import { freshReadings } from '../harness/fresh-readings.js';
import { platform, type RigBench } from '../harness/platform-rig.js';

const config = makeConfig({
  id: 'rig04-analog',
  title: 'Analog inputs and outputs',
  description: '0, 2.5, 5 and 9 V on every analog wire and loop of the DUT',
});

const DUT = inject('rigDut') === 'MC.03' ? 'MC.03' : 'MC.02';

/** The voltages of test-rig/02 §4.1. Down to 0, so that each one is a change and the last is the rest. */
const VOLTS = [9, 5, 2.5, 0] as const;

// Our own choices, not measured: generous upper bounds (test-rig/02 §4).
const SETTLE = { timeout: 60_000, interval: 200 };
const READY = { timeout: 2 * 60_000, interval: 500 };

/** What an input answers in the mode for 0–10 V (12 §11.1). */
const measuredVolts = z.looseObject({ mode: z.literal('voltage10'), value: z.number() });

/** The analog loops of a controller or an extension. */
const loopsOf = ({ rig }: RigBench, component: Name) =>
  rig.loops().filter(({ from }) => from.startsWith(`${component}.AO.`));

/** The analog outputs of the DUT and of IE.02 that are in a wire or a loop. */
const outputsOf = (bench: RigBench): readonly Name[] => [
  ...bench.rig.ends('AO'),
  ...(DUT === 'MC.02' ? bench.rig.ends('AO', 'IE.02') : []),
  ...[DUT, 'IE.02'].flatMap((component) => loopsOf(bench, component)).map(({ from }) => from),
];

const setVolts = ({ dut, at }: RigBench, output: Name, volts: number) =>
  dut.set(at(output), { mode: 'voltage10', value: volts });

/** The input may be off, or in another mode. */
const measureVolts = ({ dut, at }: RigBench, input: Name) =>
  dut.set(`${at(input)}.inputMode`, { mode: 'voltage10' });

/** What the input of the DUT measures, from a scan after this call. */
async function readInput({ dut, at }: RigBench, input: Name): Promise<number> {
  const address = at(input);
  const values = await freshReadings(dut, [address], measuredVolts);
  return values[address]?.value ?? Number.NaN;
}

/** Sets each voltage and waits until the other end has it, within the tolerance of `rig.yaml`. */
async function expectVolts(link: {
  readonly name: string;
  readonly tolerance: number;
  readonly write: (volts: number) => Promise<unknown>;
  readonly read: () => Promise<number>;
}): Promise<void> {
  const { name, tolerance, write, read } = link;
  for (const volts of VOLTS) {
    const message = `${name}: off by, at ${String(volts)} V`;
    const deviation = async () => Math.abs((await read()) - volts);
    await write(volts);
    await expect.poll(deviation, { ...SETTLE, message }).toBeLessThanOrEqual(tolerance);
    // again: a voltage on its way to a wrong one may pass the right one
    expect(await deviation(), message).toBeLessThanOrEqual(tolerance);
  }
}

/** Host → input of the DUT. */
async function expectHostToInputs(bench: RigBench, inputs: readonly Name[]): Promise<void> {
  expect(inputs).not.toEqual([]);
  for (const input of inputs) {
    await measureVolts(bench, input);
    await expectVolts({
      name: `host → ${input}`,
      tolerance: bench.toleranceOf(input),
      write: (volts) => bench.rig.drive(input, volts),
      read: () => readInput(bench, input),
    });
  }
}

/** Output of the DUT → host. */
async function expectOutputsToHost(bench: RigBench, outputs: readonly Name[]): Promise<void> {
  expect(outputs).not.toEqual([]);
  for (const output of outputs) {
    await expectVolts({
      name: `${output} → host`,
      tolerance: bench.toleranceOf(output),
      write: (volts) => setVolts(bench, output, volts),
      read: async () => Number(await bench.rig.read(output)),
    });
  }
}

/** Output → input, both on the DUT or its extension. */
async function expectLoops(bench: RigBench, component: Name): Promise<void> {
  const loops = loopsOf(bench, component);
  expect(loops).not.toEqual([]);
  for (const { from, to } of loops) {
    await measureVolts(bench, to);
    await expectVolts({
      name: `${from} → ${to}`,
      tolerance: bench.toleranceOf(from),
      write: (volts) => setVolts(bench, from, volts),
      read: () => readInput(bench, to),
    });
  }
}

e2e(config, (test) => {
  beforeEach(async () => {
    const bench = await platform.getRig();
    const { dut, at } = bench;
    // `unreachable` until the handshake of its board and the first scan
    for (const output of outputsOf(bench)) {
      await expect.poll(() => dut.get(at(output)), { ...READY, message: output }).toBeDefined();
    }
  });
  afterEach(async () => {
    const bench = await platform.getRig();
    for (const output of outputsOf(bench)) await setVolts(bench, output, 0);
    for (const input of bench.rig.ends('AI')) await bench.rig.drive(input, 0);
  });

  // The host has no analog wire to MC.03 (test-rig/01 §2.3).
  test.runIf(DUT === 'MC.02')(
    '[test-rig/02 §4.1] 0, 2.5, 5 and 9 V of the host arrive at each wired input of the controller',
    async () => {
      const bench = await platform.getRig();
      await expectHostToInputs(bench, bench.rig.ends('AI'));
    },
  );

  test.runIf(DUT === 'MC.02')(
    '[test-rig/02 §4.1] 0, 2.5, 5 and 9 V of each wired output of the controller arrive at the host',
    async () => {
      const bench = await platform.getRig();
      await expectOutputsToHost(bench, bench.rig.ends('AO'));
    },
  );

  test.runIf(DUT === 'MC.02')(
    '[test-rig/02 §4.1] 0, 2.5, 5 and 9 V of each wired output of IE.02 arrive at the host',
    async () => {
      const bench = await platform.getRig();
      await expectOutputsToHost(bench, bench.rig.ends('AO', 'IE.02'));
    },
  );

  test('[test-rig/02 §4.1] 0, 2.5, 5 and 9 V pass each analog loop of the controller', async () => {
    await expectLoops(await platform.getRig(), DUT);
  });

  test.runIf(DUT === 'MC.02')(
    '[test-rig/02 §4.1] 0, 2.5, 5 and 9 V pass each analog loop of IE.02',
    async () => {
      await expectLoops(await platform.getRig(), 'IE.02');
    },
  );
});
