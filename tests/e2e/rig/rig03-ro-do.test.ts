/** The relays and digital outputs of the controller. Those of its extensions are in `rig05`. */
import type { Value } from '@kapsle/client';
import type { Name } from '@kapsle/rig';
import { beforeEach, expect, inject } from 'vitest';

import { controllerDigital, type ControllerDigital } from '../harness/controller-digital.js';
import { e2e, makeConfig } from '../harness/define.js';
import { platform, type RigBench } from '../harness/platform-rig.js';

const config = makeConfig({
  id: 'rig03-ro-do',
  title: 'Relays and digital outputs',
  description: 'Each output switches its own wire and no other; each loop of the controller closes',
});

const DUT = inject('rigDut') === 'MC.03' ? 'MC.03' : 'MC.02';

/** Our own choice, not measured: a generous upper bound (test-rig/02 §4). */
const FOLLOW = { timeout: 30_000, interval: 100 };

/** What a relay and a digital output take (12 §11.1). */
const wireValue = (output: Name, on: boolean): Value =>
  output.startsWith(`${DUT}.DO.`) ? { mode: 'bool', value: on } : on;

/** The outputs that the host watches, and what it reads from them. */
function watched({ rig }: RigBench) {
  const outputs = [...rig.ends('RO'), ...rig.ends('DO')];
  return {
    read: async () => {
      const states: Record<Name, boolean | number> = {};
      for (const output of outputs) states[output] = await rig.read(output);
      return states;
    },
    /** What `read()` gives when this output is on and every other one is off. */
    onlyOn: (on?: Name) => Object.fromEntries(outputs.map((output) => [output, output === on])),
  };
}

/** The digital loops with both ends on the controller itself. */
const loopsOf = ({ rig }: RigBench) =>
  rig.loops().filter(({ from }) => from.startsWith(`${DUT}.RO.`));

e2e(config, (test) => {
  let digital: ControllerDigital;

  beforeEach(async () => {
    digital = await controllerDigital(await platform.getRig());
    // `rig.reset()` moves only the outputs of the host
    await digital.allOff();
    return () => digital.allOff();
  });

  test.for([
    ['relay', 'RO'],
    ['digital output', 'DO'],
  ] as const)(
    '[test-rig/02 §4.1] each wired %s switches its own wire on and off, and no other',
    async ([, signal]) => {
      const bench = await platform.getRig();
      const { rig, dut, at } = bench;
      const wires = watched(bench);
      const outputs = rig.ends(signal);
      expect(outputs).not.toEqual([]);
      await expect.poll(wires.read, FOLLOW).toEqual(wires.onlyOn());

      for (const output of outputs) {
        await dut.set(at(output), wireValue(output, true));
        await expect
          .poll(() => rig.read(output), { ...FOLLOW, message: `${output} on` })
          .toBe(true);
        expect(await wires.read(), `${output} on`).toEqual(wires.onlyOn(output));

        await dut.set(at(output), wireValue(output, false));
        await expect
          .poll(() => rig.read(output), { ...FOLLOW, message: `${output} off` })
          .toBe(false);
        expect(await wires.read(), `${output} off`).toEqual(wires.onlyOn());
      }
    },
  );

  test('[test-rig/02 §4.1] each digital loop of the controller closes and opens', async () => {
    const bench = await platform.getRig();
    const { dut, at } = bench;
    const loops = loopsOf(bench);
    expect(loops).not.toEqual([]);

    for (const { from, to } of loops) {
      // off first, so that an input that is always 1 is seen
      for (const on of [false, true, false]) {
        await dut.set(at(from), wireValue(from, on));
        await expect
          .poll(() => dut.get(at(to)), { ...FOLLOW, message: `${from} → ${to}: ${String(on)}` })
          .toMatchObject({ value: on });
      }
    }
  });

  test('[test-rig/01 §2.3] while one output is on, no other input of the controller and no other wire changes', async () => {
    const bench = await platform.getRig();
    const { rig, dut, at } = bench;
    const wires = watched(bench);
    const loops = loopsOf(bench);
    expect(await digital.readInputs()).toEqual(digital.onlyOn());

    for (const output of [...rig.ends('RO'), ...rig.ends('DO'), ...loops.map(({ from }) => from)]) {
      const closed = loops.filter(({ from }) => from === output).map(({ to }) => at(to));
      await dut.set(at(output), wireValue(output, true));

      // the scans of `readInputs()` also give a wrong relay the time to close
      expect(await digital.readInputs(), `${output} on`).toEqual(digital.onlyOn(...closed));
      expect(await wires.read(), `${output} on`).toEqual(wires.onlyOn(output));

      await dut.set(at(output), wireValue(output, false));
    }
  });
});
