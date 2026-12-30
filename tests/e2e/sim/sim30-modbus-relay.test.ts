import { driverKit } from '@kapsle/driver-kit';
import { createModbusTransport, MODBUS_RAW, modbusPlugin } from '@kapsle/modbus-kit';
import { createKit, driverId } from '@kapsle/module-sdk';
import { fakeContext } from '@kapsle/module-sdk/testing';
import { startSim } from '@kapsle/simulator';
import { expect, onTestFinished, vi } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { RunningClock } from '../harness/modbus-kit.js';

const config = makeConfig({
  id: 'modbus-relay',
  title: 'a modbus-relay facade over a Raw Relay Driver',
  description:
    'A simulated unit is read and written through the driver of another instance (11 §4)',
});

const RS = driverId('rs485-1');

/**
 * The `modbus-kit` driver on a simulated TCP line with unit 3, and a facade of another instance on
 * it. The two are linked in memory.
 */
async function setup() {
  const sim = await startSim({ transport: 'tcp', units: [] });
  onTestFinished(() => sim.close());
  sim.addUnit(3, {
    coils: { 0: true, 1: false },
    discreteInputs: { 0: false, 1: true },
    holdingRegisters: { 100: 11, 101: 22 },
    inputRegisters: { 200: 33 },
  });
  sim.addUnit(4, { holdingRegisters: { 100: 1 } });
  if (sim.endpoint.kind === 'serial') throw new Error('a TCP line was asked for');
  const { host, port } = sim.endpoint;

  const base = fakeContext({ id: RS, type: 'modbus-kit' });
  base.plugins.add('device', MODBUS_RAW.kind, MODBUS_RAW);
  const clock = new RunningClock();
  // So that a deadline of a request means the same to the engine.
  await base.clock.advance(clock.now());
  const kit = createKit<{ readonly driverKit: typeof driverKit }>('driver', {
    hostKits: { driver: { driverKit, modbus: {}, line: {} }, api: { ws: {} } },
    plugins: base.plugins,
  });
  const driver = (await modbusPlugin(kit)).createInstance({ ...base, clock });
  await driver.configure({
    transport: {
      kind: 'modbus-tcp',
      host,
      port,
      timeoutMs: 250,
      maxFailures: 2,
      probeMs: 60_000,
    },
  });
  onTestFinished(() => driver.stop());
  await driver.start();

  const ac = fakeContext({ id: driverId('ac') });
  // A deadline of the facade crosses to the driver's side as it is.
  await ac.clock.advance(clock.now());
  ac.messaging.peer(RS, {
    onRequest: (req) => base.messaging.request(req),
    onEmit: base.messaging.onEmit,
    expand: base.messaging.expand,
  });
  const relay = createModbusTransport({ kind: 'modbus-relay', driverId: RS }, ac);
  onTestFinished(() => relay.close());
  await relay.open();
  // The check of the target and the connection to the line take a moment.
  await vi.waitFor(async () => {
    expect(await relay.readHoldingRegisters({ unitId: 3, address: 100, count: 1 })).toMatchObject({
      ok: true,
    });
  });
  return { sim, relay };
}

e2e(config, (test) => {
  test('[11 §4] a modbus-relay facade reads a simulated unit', async () => {
    const { relay } = await setup();
    const at = { unitId: 3 };

    expect(await relay.readCoils({ ...at, address: 0, count: 2 })).toEqual({
      ok: true,
      result: [true, false],
    });
    expect(await relay.readDiscreteInputs({ ...at, address: 0, count: 2 })).toEqual({
      ok: true,
      result: [false, true],
    });
    expect(await relay.readHoldingRegisters({ ...at, address: 100, count: 2 })).toEqual({
      ok: true,
      result: [11, 22],
    });
    expect(await relay.readInputRegisters({ ...at, address: 200, count: 1 })).toEqual({
      ok: true,
      result: [33],
    });
  });

  test('[11 §4] a modbus-relay facade writes a simulated unit', async () => {
    const { sim, relay } = await setup();
    const at = { unitId: 3 };

    expect(await relay.writeSingleCoil({ ...at, address: 1, value: true })).toEqual({
      ok: true,
      result: true,
    });
    expect(await relay.writeSingleRegister({ ...at, address: 100, value: 44 })).toEqual({
      ok: true,
      result: 44,
    });
    expect(await relay.updateRegister({ ...at, address: 101, mask: 0x0f, value: 0x01 })).toEqual({
      ok: true,
      result: 0x11,
    });
    expect(await relay.readCoils({ ...at, address: 0, count: 2 })).toEqual({
      ok: true,
      result: [true, true],
    });
    expect(await relay.readHoldingRegisters({ ...at, address: 100, count: 2 })).toEqual({
      ok: true,
      result: [44, 0x11],
    });

    expect(
      await relay.writeMultipleCoils({ ...at, address: 0, values: [false, false] }),
    ).toMatchObject({ ok: true });
    expect(
      await relay.writeMultipleRegisters({ ...at, address: 100, values: [5, 6] }),
    ).toMatchObject({ ok: true });
    expect(await relay.readCoils({ ...at, address: 0, count: 2 })).toEqual({
      ok: true,
      result: [false, false],
    });
    expect(await relay.readHoldingRegisters({ ...at, address: 100, count: 2 })).toEqual({
      ok: true,
      result: [5, 6],
    });
    expect(sim.requests.map(({ fn }) => fn).filter((fn) => [5, 6, 15, 16].includes(fn))).toEqual([
      5, 6, 6, 15, 16,
    ]);
  });

  test('[11 §5] a slave exception and a silent unit arrive with their kind; health follows', async () => {
    const { sim, relay } = await setup();
    const silent = { unitId: 4, address: 100, count: 1 };

    expect(await relay.readHoldingRegisters({ unitId: 3, address: 500, count: 1 })).toMatchObject({
      ok: false,
      kind: 'domain-error',
      domainErrorKind: 'illegal-data-address',
      info: { code: 2 },
    });
    expect(relay.health(3).state).toBe('online');

    sim.unit(4).gone();
    expect(await relay.readHoldingRegisters(silent)).toMatchObject({ kind: 'timeout' });
    expect(relay.health(4).state).toBe('degraded');
    expect(await relay.readHoldingRegisters(silent)).toMatchObject({ kind: 'timeout' });
    expect(relay.health(4).state).toBe('offline');
    expect(await relay.readHoldingRegisters(silent)).toMatchObject({ kind: 'unreachable' });
    expect(relay.health().state).toBe('degraded');
  });
});
