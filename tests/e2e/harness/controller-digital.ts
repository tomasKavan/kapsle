import { isDriverKitIntrospection } from '@kapsle/module-sdk';
import { expect } from 'vitest';
import { z } from 'zod';

import { freshReadings } from './fresh-readings.js';
import type { RigBench } from './platform-rig.js';

/** Our own choice, not measured: a generous upper bound (test-rig/02 §4). */
const START = { timeout: 2 * 60_000, interval: 500 };

/** The digital inputs and outputs of the controller in use, without its extensions. */
export interface ControllerDigital {
  /** The address of every input that `PLC` has, wired or not. */
  readonly inputs: readonly string[];
  /** Every input by its address, from a scan after this call. */
  readInputs(): Promise<Readonly<Record<string, boolean>>>;
  /** What `readInputs()` gives when these inputs are 1 and every other one is 0. */
  onlyOn(...addresses: readonly string[]): Readonly<Record<string, boolean>>;
  /** Every relay and digital output off, wired or not, and every input the host drives to 0. */
  allOff(): Promise<void>;
}

/** Waits until `PLC` has found its boards. It moves nothing. */
export async function controllerDigital({ rig, dut }: RigBench): Promise<ControllerDigital> {
  const introspect = async () => {
    const answer = await dut.get('PLC:$introspect');
    if (!isDriverKitIntrospection(answer)) throw new Error('not an introspection of driver-kit');
    return answer.devices;
  };
  // `not-ready` until the api has read it
  await expect.poll(async () => (await introspect()).length, START).toBeGreaterThan(0);
  const devices = await introspect();
  const addressesOf = (kind: string): readonly string[] =>
    devices.filter((device) => device.kind === kind).map(({ tail }) => `PLC:${tail}`);

  const inputs = addressesOf('unipi.di');
  const readInputs = () => freshReadings(dut, inputs, z.boolean());
  await readInputs();

  return {
    inputs,
    readInputs,
    onlyOn: (...addresses) =>
      Object.fromEntries(inputs.map((input) => [input, addresses.includes(input)])),
    allOff: async () => {
      for (const relay of addressesOf('unipi.ro')) await dut.set(relay, false);
      for (const output of addressesOf('unipi.do')) {
        await dut.set(output, { mode: 'bool', value: false });
      }
      for (const input of rig.ends('DI')) await rig.drive(input, false);
    },
  };
}
