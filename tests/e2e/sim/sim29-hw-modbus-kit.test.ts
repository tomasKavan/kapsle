import { createDriverKit } from '@kapsle/driver-kit';
import type { UnresolvedDefinition } from '@kapsle/hw-definitions';
import { createHwModbusKit } from '@kapsle/modbus-kit';
import {
  address,
  channel,
  createKit,
  driverId,
  millis,
  tail,
  Values,
  type Method,
  type Value,
} from '@kapsle/module-sdk';
import { fakeContext } from '@kapsle/module-sdk/testing';
import { expect, onTestFinished, vi } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { startModbusEngine } from '../harness/modbus-kit.js';

const config = makeConfig({
  id: 'hw-modbus-kit',
  title: 'a definition bound over the real Modbus engine',
  description: 'The addresses a definition names are the ones read and written (12 §14)',
});

const level = createKit('device').device('acme.level', {
  '@': channel(Values.uint16(), { subscribe: true }),
});
const flag = createKit('device').device('acme.flag', {
  '@': channel(Values.bool(), { subscribe: true }),
});

/** Stands in for the plugin of 12 §11.4, which the package does not export. */
const { device, reading } = createKit('device');
const typeInfo = device('modbus-kit.typeInfo', {
  '@': reading(
    Values.struct({
      definition: Values.string(),
      vendor: Values.string(),
      device: Values.string(),
      name: Values.string(),
    }),
  ),
});

const DEFINITION: UnresolvedDefinition = {
  id: 'custom/modbus/acme/box',
  transport: 'modbus',
  vendor: 'acme',
  device: 'box',
  name: 'Acme box',
  handshake: 'none',
  identifies: {},
  blocks: [
    { id: 'registers', type: 'holdingReg', start: 100, count: 2, rate: 'fast' },
    { id: 'coils', type: 'coil', start: 20, count: 2, rate: 'fast' },
  ],
  groups: [],
  features: [
    { kind: 'acme.level', count: 2, value: { holdingReg: { addr: 100, encoding: 'uint16' } } },
    { kind: 'acme.flag', count: 2, value: { coil: { addr: 20 } } },
  ],
};

/** Unit 3 of a simulated line, with `DEFINITION` bound and scanning. */
async function setup() {
  const { sim, transport, clock, close } = await startModbusEngine('tcp', { timeoutMs: 500 });
  onTestFinished(() => close());
  sim.addUnit(3, { holdingRegisters: { 100: 11, 101: 22 }, coils: { 20: false, 21: true } });

  const ctx = fakeContext();
  const { log, plugins, calendar } = ctx;
  for (const type of [level, flag]) plugins.add('device', type.kind, type);
  plugins.add('device', typeInfo.kind, typeInfo);
  // So that a deadline of a request means the same to the engine.
  await ctx.clock.advance(clock.now());

  const kit = createDriverKit(ctx);
  const hw = createHwModbusKit(kit, transport, {
    clock,
    calendar,
    log,
    plugins,
  });
  const loaded = await hw.resolveDefinition(DEFINITION);
  if (!loaded.ok) throw new Error(`rejected: ${JSON.stringify(loaded.issues)}`);
  hw.bindTypeInfo(3, DEFINITION, { en: 'Unit 3' });
  const binding = hw.bindDefinition(3, loaded.value, { fast: millis(50) }, { en: 'Unit 3' });
  onTestFinished(() => {
    binding.unbind();
  });
  kit.attach();
  binding.markReady();

  const request = (verb: Method, at: string, payload?: Value) =>
    ctx.messaging.request({
      address: address(driverId('self'), tail(at)),
      method: verb,
      ...(payload === undefined ? {} : { payload }),
    });
  const get = async (at: string) => {
    const res = await request('GET', at);
    return res.ok ? res.body : res.error.kind;
  };
  const all = () =>
    Promise.all(
      ['3.acme.level.01', '3.acme.level.02', '3.acme.flag.01', '3.acme.flag.02'].map(get),
    );
  return { sim, request, all };
}

e2e(config, (test) => {
  test('[12 §14] a fixture definition reads the addresses it names', async () => {
    const { all } = await setup();

    await vi.waitFor(async () => {
      expect(await all()).toEqual([11, 22, false, true]);
    });
  });

  test('[12 §14] a fixture definition writes the addresses it names', async () => {
    const { sim, request, all } = await setup();
    await vi.waitFor(async () => {
      expect(await all()).toEqual([11, 22, false, true]);
    });

    expect((await request('SET', '3.acme.level.02', 33)).ok).toBe(true);
    expect((await request('SET', '3.acme.flag.01', true)).ok).toBe(true);

    expect(sim.requests.filter(({ fn }) => [5, 6, 16].includes(fn))).toEqual([
      expect.objectContaining({ address: 101 }),
      expect.objectContaining({ address: 20 }),
    ]);
    // What the next scans read is what was written.
    const read = sim.requests.length;
    await vi.waitFor(() => {
      expect(sim.requests.length).toBeGreaterThan(read + 4);
    });
    expect(await all()).toEqual([11, 33, true, true]);
  });
});
