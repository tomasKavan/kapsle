/** The digital inputs of the controller. Those of its extensions are in `rig05`. */
import { beforeEach, expect, inject } from 'vitest';

import { controllerDigital, type ControllerDigital } from '../harness/controller-digital.js';
import { e2e, makeConfig } from '../harness/define.js';
import { platform } from '../harness/platform-rig.js';

const config = makeConfig({
  id: 'rig02-di',
  title: 'Digital inputs',
  description: 'Each input the host drives changes alone; an input without a wire stays 0',
});

const DUT = inject('rigDut') === 'MC.03' ? 'MC.03' : 'MC.02';

/** Inputs by section (test-rig/01 §1.2, 14 §4): 8 on MC.02, 36 on MC.03. */
const INPUTS_OF_SECTIONS = { 'MC.02': [4, 4], 'MC.03': [4, 16, 16] }[DUT];

/** Our own choice, not measured: a generous upper bound (test-rig/02 §4). */
const FOLLOW = { timeout: 30_000, interval: 100 };

e2e(config, (test) => {
  let digital: ControllerDigital;

  beforeEach(async () => {
    digital = await controllerDigital(await platform.getRig());
    // on MC.03 the host drives over `NC`, so after the reset its inputs are 1
    await digital.allOff();
    return () => digital.allOff();
  });

  test('[test-rig/01 §1.2] the controller has all its digital inputs', async () => {
    const { at } = await platform.getRig();
    const printed = INPUTS_OF_SECTIONS.flatMap((count, i) =>
      Array.from({ length: count }, (_, n) => at(`${DUT}.DI.${String(i + 1)}${String(n + 1)}`)),
    );

    expect(digital.inputs.toSorted()).toEqual(printed.toSorted());
  });

  test('[test-rig/02 §4.1] each driven input goes to 1 and back to 0, and no other changes', async () => {
    const { rig, dut, at } = await platform.getRig();
    const driven = rig.ends('DI');
    expect(driven).not.toEqual([]);
    expect(await digital.readInputs()).toEqual(digital.onlyOn());

    for (const input of driven) {
      await rig.drive(input, true);
      await expect
        .poll(() => dut.get(at(input)), { ...FOLLOW, message: `${input} on` })
        .toMatchObject({ value: true });
      expect(await digital.readInputs(), `${input} on`).toEqual(digital.onlyOn(at(input)));

      await rig.drive(input, false);
      await expect
        .poll(() => dut.get(at(input)), { ...FOLLOW, message: `${input} off` })
        .toMatchObject({ value: false });
      expect(await digital.readInputs(), `${input} off`).toEqual(digital.onlyOn());
    }
  });

  test('[test-rig/02 §1] an input in no wire and no loop reads 0, with all driven inputs at 0 and at 1', async () => {
    const { rig, at } = await platform.getRig();
    const driven = rig.ends('DI');
    const wired = [...driven, ...rig.loops().map(({ to }) => to)].map(at);
    const unwired = digital.inputs.filter((input) => !wired.includes(input));
    expect(unwired).not.toEqual([]);
    const readUnwired = async () => {
      const values = await digital.readInputs();
      return unwired.filter((input) => values[input] !== false);
    };

    expect(await readUnwired(), 'not 0, driven inputs at 0').toEqual([]);

    for (const input of driven) await rig.drive(input, true);
    await expect
      .poll(() => digital.readInputs(), { ...FOLLOW, message: 'all driven inputs on' })
      .toMatchObject(Object.fromEntries(driven.map((input) => [at(input), true])));

    expect(await readUnwired(), 'not 0, driven inputs at 1').toEqual([]);
  });
});
