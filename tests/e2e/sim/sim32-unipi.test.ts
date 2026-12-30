import { createDriverKit } from '@kapsle/driver-kit';
import type { UnresolvedDefinition } from '@kapsle/hw-definitions';
import { binderKind, createHwModbusKit, handshakeKind } from '@kapsle/modbus-kit';
import {
  address,
  createKit,
  driverId,
  millis,
  tail,
  Values,
  type Method,
  type Value,
} from '@kapsle/module-sdk';
import { fakeContext } from '@kapsle/module-sdk/testing';
import { unipiHandshake, unipiSectionWatchdog, unipiSectionWatchdogBinder } from '@kapsle/unipi';
import { expect, onTestFinished, vi } from 'vitest';

import { e2e, makeConfig } from '../harness/define.js';
import { startModbusEngine } from '../harness/modbus-kit.js';

const config = makeConfig({
  id: 'unipi',
  title: '`unipi.handshake` and the section watchdog over the real Modbus engine',
  description: 'Both plugins of `@kapsle/unipi` on simulated Patron M527 sections (12 §8, §10)',
});

const HARDWARE_ID = 7;
const FIRMWARE = 0x0600;

/** What the vendor maps list for each section of an M527; section n is unit n. */
const SECTIONS = [
  [1, { di: 4, do: 4, ro: 0, ai: 1, ao: 1 }],
  [2, { di: 4, do: 0, ro: 5, ai: 4, ao: 4 }],
] as const;

/** The real engine over a sim that serves sections 1 and 2, and a kit with the plugins. */
async function start() {
  const { sim, transport, clock, close } = await startModbusEngine(
    'tcp',
    { timeoutMs: 250, maxFailures: 5, probeMs: 2000 },
    {},
    SECTIONS.map(([section]) => ({ id: section, map: 'patron/Patron_M527', section })),
  );
  onTestFinished(() => close());
  for (const [unit] of SECTIONS) sim.unit(unit).set('Hardware ID', HARDWARE_ID);

  const ctx = fakeContext();
  const { log, plugins, calendar } = ctx;
  // Stands in for the plugin of 12 §11.4, which `modbus-kit` does not export.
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
  const watchdog = await unipiSectionWatchdog(createKit('device'));
  plugins.add('device', watchdog.kind, watchdog);
  plugins.add('device', typeInfo.kind, typeInfo);
  const binder = await unipiSectionWatchdogBinder(
    createKit('modbus-binder', { definition: binderKind }),
  );
  plugins.add('modbus-binder', binder.kind, binder);
  const handshake = await unipiHandshake(
    createKit('modbus-handshake', { definition: handshakeKind }),
  );
  plugins.add('modbus-handshake', handshake.name, handshake);
  // So that a deadline of a request means the same to the engine.
  await ctx.clock.advance(clock.now());

  const kit = createDriverKit(ctx);
  const hw = createHwModbusKit(kit, transport, { clock, calendar, log, plugins });
  return { sim, ctx, kit, hw };
}

function definition(changes: Partial<UnresolvedDefinition> = {}): UnresolvedDefinition {
  return {
    id: 'unipi/modbus/unipi/m527',
    transport: 'modbus',
    vendor: 'unipi',
    device: 'm527',
    name: 'Patron M527',
    handshake: 'unipi.handshake',
    identifies: { hardwareId: HARDWARE_ID, minFirmware: FIRMWARE },
    blocks: [],
    groups: [],
    features: [],
    ...changes,
  };
}

/** The watchdog of section 1, at the addresses of its vendor map. */
const STATUS = 'Section MasterWatchDog (MWD) Status';
const TIMEOUT = 'Section MasterWatchDog (MWD) Timeout (in 1ms)';
const status = (bitOffset: number) => ({
  holdingReg: { addr: 6, encoding: 'bool', bitOffset },
});
const WATCHDOG = definition({
  blocks: [
    { id: 'status', type: 'holdingReg', start: 6, count: 1, rate: 'fast' },
    { id: 'timeout', type: 'holdingReg', start: 1008, count: 1, rate: 'fast' },
  ],
  features: [
    {
      kind: 'unipi.sectionWatchdog',
      count: 1,
      enabled: status(0),
      rebootDetected: { value: status(1) },
      timeoutMs: { holdingReg: { addr: 1008, encoding: 'uint16' } },
      saveConfig: { coil: { addr: 1003 } },
      reset: { coil: { addr: 1002 } },
    },
  ],
});

const AT = '1.unipi.sectionWatchdog.01';

/** Section 1 with its watchdog bound and its handshake done. */
async function bindWatchdog() {
  const world = await start();
  const { sim, ctx, kit, hw } = world;
  sim.unit(1).set(STATUS, 0b11);
  sim.unit(1).set(TIMEOUT, 5000);
  const loaded = await hw.resolveDefinition(WATCHDOG);
  if (!loaded.ok) throw new Error(`rejected: ${JSON.stringify(loaded.issues)}`);
  hw.bindTypeInfo(1, WATCHDOG, { en: 'Unit 1' });
  const binding = hw.bindDefinition(1, loaded.value, { fast: millis(50) }, { en: 'Unit 1' });
  onTestFinished(() => {
    binding.unbind();
  });
  kit.attach();
  expect(await hw.handshake(1, WATCHDOG)).toMatchObject({ ok: true });
  binding.markReady();

  const request = (verb: Method, at: string, payload?: Value) =>
    ctx.messaging.request({
      address: address(driverId('self'), tail(at)),
      method: verb,
      ...(payload === undefined ? {} : { payload }),
    });
  return { ...world, request };
}

e2e(config, (test) => {
  test('[12 §10] sections 1 and 2 pass by their hardware ID', async () => {
    const { hw } = await start();

    for (const [unit] of SECTIONS) {
      expect(await hw.handshake(unit, definition())).toMatchObject({ ok: true });
    }
  });

  test('[12 §10] sections 1 and 2 pass by their census', async () => {
    const { hw } = await start();

    for (const [unit, census] of SECTIONS) {
      const def = definition({ identifies: { minFirmware: FIRMWARE }, census });

      expect(await hw.handshake(unit, def)).toMatchObject({ ok: true });
    }
  });

  test('[12 §10] lowered firmware, wrong hardware ID and wrong census are refused', async () => {
    const { sim, hw } = await start();

    for (const [unit, census] of SECTIONS) {
      const wrongId = definition({ identifies: { hardwareId: HARDWARE_ID + 1 } });
      const wrongCensus = definition({ identifies: {}, census: { ...census, di: census.di + 1 } });

      expect(await hw.handshake(unit, wrongId)).toMatchObject({
        ok: false,
        reason: 'hardware-id-mismatch',
      });
      expect(await hw.handshake(unit, wrongCensus)).toMatchObject({
        ok: false,
        reason: 'census-mismatch',
      });
      sim.unit(unit).set('Firmware Version', FIRMWARE - 1);
      expect(await hw.handshake(unit, definition())).toMatchObject({
        ok: false,
        reason: 'firmware-below-floor',
      });
    }
  });

  test('[12 §10] a unit that does not answer is `timeout`', async () => {
    const { sim, hw } = await start();
    sim.unit(1).gone();

    expect(await hw.handshake(1, definition())).toMatchObject({ ok: false, reason: 'timeout' });
  });

  test('[12 §8] CALL `saveConfig` writes coil 1003, `reset` coil 1002', async () => {
    const { sim, request } = await bindWatchdog();
    await vi.waitFor(async () => {
      expect((await request('GET', `${AT}.enabled`)).ok).toBe(true);
    });

    expect((await request('CALL', `${AT}.saveConfig`)).ok).toBe(true);
    expect((await request('CALL', `${AT}.reset`)).ok).toBe(true);

    expect(sim.requests.filter(({ fn }) => [5, 6, 15, 16].includes(fn))).toEqual([
      expect.objectContaining({ unit: 1, fn: 5, address: 1003 }),
      expect.objectContaining({ unit: 1, fn: 5, address: 1002 }),
    ]);
  });

  test('[12 §8] the walk serves `enabled`, `rebootDetected` and `timeoutMs`', async () => {
    const { sim, request } = await bindWatchdog();
    const body = async (field: string) => {
      const res = await request('GET', `${AT}.${field}`);
      return res.ok ? res.body : res.error.kind;
    };

    await vi.waitFor(async () => {
      expect(await body('enabled')).toBe(true);
      expect(await body('rebootDetected')).toMatchObject({ value: true });
      expect(await body('timeoutMs')).toBe(5000);
    });

    expect((await request('SET', `${AT}.timeoutMs`, 2500)).ok).toBe(true);
    expect(sim.unit(1).get(TIMEOUT)).toBe(2500);
  });
});
