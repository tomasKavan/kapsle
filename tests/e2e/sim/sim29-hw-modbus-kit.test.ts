import { createDriverKit } from '@kapsle/driver-kit';
import type { UnresolvedDefinition } from '@kapsle/hw-definitions';
import { createHwModbusKit, type ModbusKindBinder } from '@kapsle/modbus-kit';
import {
  address,
  channel,
  createKit,
  driverId,
  millis,
  tail,
  Values,
  type ChannelType,
  type DeviceType,
  type Method,
  type MethodType,
  type ReadingType,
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

const { method } = createKit('device');

const pump: DeviceType<{
  readonly enabled: ChannelType<boolean>;
  readonly level: ReadingType<number>;
  readonly reset: MethodType<void>;
}> = device('acme.pump', {
  enabled: channel(Values.bool(), { subscribe: true }),
  level: reading(Values.uint16(), { subscribe: true }),
  reset: method('mutates', Values.void),
});

/** Writes the coil of `reset`, and nothing else. */
const pumpBinder: ModbusKindBinder<typeof pump.fields> = {
  kind: pump.kind,
  bind: (ctx, feature) => ({
    reset: {
      onCall: async (_args, { deadline }) => {
        const node = feature.channels[0]?.fields['reset'];
        if (node?.type !== 'method') throw new Error('no method node');
        return ctx.outcomeOf(
          await ctx.tx.writeSingleCoil({
            unitId: ctx.unitId,
            address: node.write.addr,
            value: true,
            deadline,
          }),
        );
      },
    },
  }),
};

const PUMP: UnresolvedDefinition = {
  ...DEFINITION,
  blocks: [
    { id: 'registers', type: 'holdingReg', start: 100, count: 1, rate: 'fast' },
    { id: 'coils', type: 'coil', start: 30, count: 1, rate: 'fast' },
  ],
  features: [
    {
      kind: 'acme.pump',
      count: 1,
      enabled: { coil: { addr: 30 } },
      level: { holdingReg: { addr: 100, encoding: 'uint16' } },
      reset: { coil: { addr: 40 } },
    },
  ],
};

const analog = createKit('device').device('acme.analog', {
  '@': channel(
    Values.union('mode', {
      voltage: Values.struct({ value: Values.uint16() }),
      current: Values.struct({ value: Values.uint16() }),
    }),
  ),
});

/** Both modes drive register 100; the mode is in 101. One scan in the length of a case. */
const SHARED: UnresolvedDefinition = {
  ...DEFINITION,
  blocks: [{ id: 'registers', type: 'holdingReg', start: 100, count: 2, rate: 'slow' }],
  features: [
    {
      kind: 'acme.analog',
      count: 1,
      value: { holdingReg: { addr: 100, encoding: 'uint16' } },
      mode: {
        holdingReg: { addr: 101, encoding: 'uint16' },
        options: [
          { code: 0, variant: 'voltage' },
          { code: 1, variant: 'current' },
        ],
      },
    },
  ],
};

const output = createKit('device').device('acme.output', {
  '@': channel(
    Values.union('mode', {
      bool: Values.struct({ value: Values.bool() }),
      pwm: Values.struct({ value: Values.uint16() }),
    }),
  ),
});

/** No mode register: the duty in 100 decides, `bool` is coil 21. */
const DERIVED: UnresolvedDefinition = {
  ...DEFINITION,
  blocks: [
    { id: 'registers', type: 'holdingReg', start: 100, count: 1, rate: 'fast' },
    { id: 'coils', type: 'coil', start: 21, count: 1, rate: 'fast' },
  ],
  features: [
    {
      kind: 'acme.output',
      count: 1,
      mode: { zero: 'bool', nonZero: 'pwm' },
      value: { coil: { addr: 21 } },
      pwm: { value: { holdingReg: { addr: 100, encoding: 'uint16' } } },
    },
  ],
};

/** The first registers of the unit that `definition` is bound to. */
function registers(definition: UnresolvedDefinition): Record<number, number> {
  if (definition === SHARED) return { 100: 2, 101: 0 };
  if (definition === DERIVED) return { 100: 0 };
  return { 100: 11, 101: 22 };
}

/** Unit 3 of a simulated line, with `definition` bound and scanning. */
async function setup(definition = DEFINITION) {
  const { sim, transport, clock, close } = await startModbusEngine('tcp', { timeoutMs: 500 });
  onTestFinished(() => close());
  sim.addUnit(3, {
    holdingRegisters: registers(definition),
    coils: { 20: false, 21: true, 30: false, 40: false },
  });

  const ctx = fakeContext();
  const { log, plugins, calendar } = ctx;
  for (const type of [level, flag, pump, analog, output]) plugins.add('device', type.kind, type);
  plugins.add('modbus-binder', pumpBinder.kind, pumpBinder);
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
  const loaded = await hw.resolveDefinition(definition);
  if (!loaded.ok) throw new Error(`rejected: ${JSON.stringify(loaded.issues)}`);
  hw.bindTypeInfo(3, definition, { en: 'Unit 3' });
  const rates = { fast: millis(50), slow: millis(60_000) };
  const binding = hw.bindDefinition(3, loaded.value, rates, { en: 'Unit 3' });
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
  return { sim, transport, request, get, all };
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

  test('[12 §14] a binder writes a coil; the walk reads and writes the other fields', async () => {
    const { sim, request, get } = await setup(PUMP);
    const fields = () => Promise.all(['enabled', 'level'].map((f) => get(`3.acme.pump.01.${f}`)));
    await vi.waitFor(async () => {
      expect(await fields()).toEqual([false, 11]);
    });

    expect((await request('CALL', '3.acme.pump.01.reset')).ok).toBe(true);
    expect((await request('SET', '3.acme.pump.01.enabled', true)).ok).toBe(true);

    expect(sim.requests.filter(({ fn }) => [5, 6, 16].includes(fn))).toEqual([
      expect.objectContaining({ fn: 5, address: 40 }),
      expect.objectContaining({ fn: 5, address: 30 }),
    ]);
    const read = sim.requests.length;
    await vi.waitFor(() => {
      expect(sim.requests.length).toBeGreaterThan(read + 4);
    });
    expect(await fields()).toEqual([true, 11]);
  });

  test('[12 §14] a mode change on a shared register writes 0, mode, value', async () => {
    const { sim, request, get } = await setup(SHARED);
    await vi.waitFor(async () => {
      expect(await get('3.acme.analog.01')).toEqual({ mode: 'voltage', value: 2 });
    });
    const read = sim.requests.length;

    expect((await request('SET', '3.acme.analog.01', { mode: 'current', value: 8 })).ok).toBe(true);

    expect(sim.requests.slice(read).map(({ fn, address }) => [fn, address])).toEqual([
      [6, 100],
      [6, 101],
      [6, 100],
    ]);
  });

  test('[12 §14] when the mode is refused, the shared register was set to 0 first', async () => {
    const { sim, transport, request, get } = await setup(SHARED);
    await vi.waitFor(async () => {
      expect(await get('3.acme.analog.01')).toEqual({ mode: 'voltage', value: 2 });
    });
    // No scan is due, so the next request that touches 101 is the write of the mode.
    sim.unit(3).fault('exception', { address: 101, code: 6 });

    const res = await request('SET', '3.acme.analog.01', { mode: 'current', value: 8 });

    expect(res.ok).toBe(false);
    // The simulator logs no values, so the registers tell what was written.
    expect(
      await transport.readHoldingRegisters({ unitId: 3, address: 100, count: 2 }),
    ).toMatchObject({ ok: true, result: [0, 0] });
  });

  test('[12 §14] `bool` ↔ `pwm` switches the old register off, then sets the new one', async () => {
    const { sim, transport, request, get } = await setup(DERIVED);
    const writesFrom = (from: number) =>
      sim.requests
        .slice(from)
        .filter(({ fn }) => [5, 6, 16].includes(fn))
        .map(({ fn, address }) => [fn, address]);
    const coil = () => transport.readCoils({ unitId: 3, address: 21, count: 1 });
    const duty = () => transport.readHoldingRegisters({ unitId: 3, address: 100, count: 1 });
    await vi.waitFor(async () => {
      expect(await get('3.acme.output.01')).toEqual({ mode: 'bool', value: true });
    });

    const first = sim.requests.length;
    expect((await request('SET', '3.acme.output.01', { mode: 'pwm', value: 2400 })).ok).toBe(true);
    expect(writesFrom(first)).toEqual([
      [5, 21],
      [6, 100],
    ]);
    expect(await coil()).toMatchObject({ ok: true, result: [false] });
    expect(await duty()).toMatchObject({ ok: true, result: [2400] });

    const second = sim.requests.length;
    expect((await request('SET', '3.acme.output.01', { mode: 'bool', value: true })).ok).toBe(true);
    expect(writesFrom(second)).toEqual([
      [6, 100],
      [5, 21],
    ]);
    expect(await coil()).toMatchObject({ ok: true, result: [true] });
    expect(await duty()).toMatchObject({ ok: true, result: [0] });
  });
});
