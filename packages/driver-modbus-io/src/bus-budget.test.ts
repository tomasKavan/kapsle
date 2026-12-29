import { nominalReadMs, t35Ms } from '@kapsle/modbus-kit';
import { describe, expect, it, onTestFinished } from 'vitest';

import {
  addUnit,
  bit,
  block,
  boot,
  definition,
  figures,
  line,
  RTU,
  warnings,
  type BlockType,
  type DefinitionFile,
  type Rig,
  type Transport,
} from './testing/modbus-io-fixtures.js';

async function start(...definitions: readonly DefinitionFile[]): Promise<Rig> {
  const rig = await boot();
  onTestFinished(() => rig.dispose());
  for (const [i, file] of definitions.entries()) {
    await rig.writeDefinition(file);
    addUnit(rig.tx, i + 1);
  }
  return rig;
}

const SLOW_RTU = { ...RTU, baudRate: 9600 } as const;

const flags = { kind: 'acme.flag', count: 1, value: bit(100) };
const watchdog = { kind: 'unipi.sectionWatchdog', count: 1, enabled: bit(100, 1) };

/** `count` blocks of 125 registers at `slow`, 278 ms each at 9600 baud, beside the flag's. */
function long(name: string, count: number): DefinitionFile {
  return definition(name, {
    blocks: [
      block('io', 'holdingReg', 100, 1),
      ...Array.from({ length: count }, (_, i) =>
        block(`long${String(i)}`, 'holdingReg', 200 * (i + 1), 125, 'slow'),
      ),
    ],
  });
}

const guard = definition('guard', { features: [flags, watchdog] });
const plain = definition('plain');

const units = (changes: Parameters<typeof line>[1] = {}) =>
  line(
    [
      [1, 'long'],
      [2, 'other'],
    ],
    { transport: SLOW_RTU, ...changes },
  );

describe('the bus budget of a `modbus-io` line', () => {
  it('[15 §5] one unit, a 10-register block at each rate, 19200 8N1: 38.4 ms and 10 %', async () => {
    const rig = await start(
      definition('box', {
        blocks: [
          block('io', 'holdingReg', 100, 10),
          block('counters', 'holdingReg', 200, 10, 'slow'),
        ],
      }),
    );

    await rig.configure(line([[1, 'box']]));

    const [logged, ...rest] = figures(rig.ctx);
    expect(rest).toEqual([]);
    expect(logged?.cycleTimeMs).toBeCloseTo(38.4, 1);
    expect(logged?.busLoadPercent).toBeCloseTo(10, 0);
    expect(warnings(rig.ctx)).toBe(0);
  });

  it('[15 §11] several units, register and bit blocks at two rates: logged at `configure()`, before any handshake', async () => {
    const blocks: readonly (readonly [string, BlockType, number, number, 'fast' | 'slow'])[] = [
      ['io', 'holdingReg', 100, 10, 'fast'],
      ['coils', 'coil', 0, 20, 'slow'],
      ['inputs', 'inputReg', 0, 4, 'slow'],
      ['bits', 'discreteInput', 0, 8, 'fast'],
    ];
    const written = blocks.map((b) => block(...b));
    const rig = await start(
      definition('box', { blocks: written.slice(0, 2) }),
      definition('other', {
        blocks: [block('io', 'holdingReg', 100, 1), ...written.slice(2)],
      }),
    );
    const all = [...blocks, ['io', 'holdingReg', 100, 1, 'fast'] as const];
    const periods = { fast: 200, slow: 5000 };
    const costs = all.map(([, type, , count, rate]) => ({
      cost: nominalReadMs(RTU, { type, count }) + t35Ms(RTU),
      period: periods[rate],
    }));
    const cycle = costs.reduce((sum, { cost }) => sum + cost, 0);
    const load = 100 * costs.reduce((sum, { cost, period }) => sum + cost / period, 0);

    await rig.configure(
      line([
        [1, 'box'],
        [2, 'other'],
      ]),
    );

    const [logged, ...rest] = figures(rig.ctx);
    expect(rest).toEqual([]);
    expect(logged?.cycleTimeMs).toBeCloseTo(cycle, 0);
    expect(logged?.busLoadPercent).toBeCloseTo(load, 0);

    await rig.run(
      line([
        [1, 'box'],
        [2, 'other'],
      ]),
    );
    expect(rig.attempts.length).toBeGreaterThan(0);
    expect(rig.attempts.every(({ afterFigures }) => afterFigures)).toBe(true);
  });

  it('[15 §11] a cycle time over 625 ms warns when a unit binds `unipi.sectionWatchdog`', async () => {
    const rig = await start(long('long', 3), { ...guard, id: 'custom/modbus/acme/other' });

    await rig.configure(units());

    expect(figures(rig.ctx)[0]?.cycleTimeMs).toBeGreaterThan(625);
    expect(figures(rig.ctx)[0]?.busLoadPercent).toBeLessThan(50);
    expect(warnings(rig.ctx)).toBe(1);
  });

  it('[15 §11] a cycle time over 625 ms does not warn when no unit binds it', async () => {
    const rig = await start(long('long', 3), { ...plain, id: 'custom/modbus/acme/other' });

    await rig.configure(units());

    expect(figures(rig.ctx)[0]?.cycleTimeMs).toBeGreaterThan(625);
    expect(warnings(rig.ctx)).toBe(0);
  });

  it('[15 §5] a cycle time under 625 ms does not warn with the watchdog', async () => {
    const rig = await start(long('long', 2), { ...guard, id: 'custom/modbus/acme/other' });

    await rig.configure(line([[1, 'long']], { transport: SLOW_RTU }));

    expect(figures(rig.ctx)[0]?.cycleTimeMs).toBeLessThan(625);
    expect(warnings(rig.ctx)).toBe(0);
  });

  it.each([
    ['with', guard],
    ['without', plain],
  ])('[15 §11] a bus load over half warns %s the watchdog', async (_, file) => {
    const rig = await start(file);

    await rig.configure(
      line([[1, file === guard ? 'guard' : 'plain']], {
        transport: SLOW_RTU,
        rates: { fast: 30 },
      }),
    );

    expect(figures(rig.ctx)[0]?.busLoadPercent).toBeGreaterThan(50);
    expect(figures(rig.ctx)[0]?.cycleTimeMs).toBeLessThan(625);
    expect(warnings(rig.ctx)).toBe(1);
  });

  it('[15 §11] neither warning refuses the start', async () => {
    const rig = await start(long('long', 3), { ...guard, id: 'custom/modbus/acme/other' });
    for (const address of [200, 400, 600]) {
      const registers = Object.fromEntries(Array.from({ length: 125 }, (_, i) => [address + i, 0]));
      rig.tx.unit(1, { holdingRegisters: registers });
    }

    await rig.run(units({ rates: { fast: 30 } }));
    await rig.advance(1000);

    expect(warnings(rig.ctx)).toBe(2);
    expect(await rig.get('1.acme.flag.01')).toBe(true);
    expect(await rig.get('2.acme.flag.01')).toBe(true);
  });

  it.each<[string, Transport]>([
    ['modbus-tcp', { kind: 'modbus-tcp', host: '10.0.0.7', port: 502 }],
    ['modbus-relay', { kind: 'modbus-relay', driverId: 'RTU' }],
  ])('[15 §11] a `%s` line logs no figure and no warning', async (_, transport) => {
    const rig = await start(long('long', 3), { ...guard, id: 'custom/modbus/acme/other' });

    await rig.configure(units({ transport, rates: { fast: 1 } }));

    expect(rig.transports).toMatchObject([transport]);
    expect(figures(rig.ctx)).toEqual([]);
    expect(warnings(rig.ctx)).toBe(0);
  });

  it('[15 §5] a unit that fails its handshake stays in the figures, logged once', async () => {
    const rig = await start(definition('box'), definition('other'));
    rig.tx.unit(2).gone();
    const cost = nominalReadMs(RTU, { type: 'holdingReg', count: 1 }) + t35Ms(RTU);

    await rig.run(
      line([
        [1, 'box'],
        [2, 'other'],
      ]),
    );
    await rig.advance(20_000);

    const [logged, ...rest] = figures(rig.ctx);
    expect(rest).toEqual([]);
    expect(logged?.cycleTimeMs).toBeCloseTo(2 * cost, 0);
  });
});
