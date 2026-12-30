import { describe, expect, it, onTestFinished } from 'vitest';

import {
  addUnit,
  bit,
  block,
  boot,
  definition,
  line,
  type DefinitionFile,
  type Rig,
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

/** `$introspect` of the driver. */
async function introspection(rig: Rig) {
  const body = await rig.get('$introspect');
  if (typeof body !== 'object' || body === null || !('devices' in body) || !('groups' in body)) {
    throw new Error(`$introspect: ${JSON.stringify(body)}`);
  }
  return body;
}

/** The tails of the units in `devices`, a list of `DeviceRef` (09 §4). */
async function tails(rig: Rig): Promise<readonly string[]> {
  const { devices } = await introspection(rig);
  if (!Array.isArray(devices)) throw new Error(`devices: ${JSON.stringify(devices)}`);
  return devices
    .map((ref) => String(Reflect.get(Object(ref), 'tail')))
    .filter((at) => /^\d/.test(at));
}

/** A block and a flag for each rate name, at holding 100, 101, …. */
function rated(rates: readonly string[]): DefinitionFile {
  return definition('box', {
    blocks: rates.map((rate, i) => block(rate, 'holdingReg', 100 + i, 1, rate)),
    features: rates.map((_, i) => ({ kind: 'acme.flag', count: 1, value: bit(100 + i) })),
  });
}

/** The time between the first reads of the block at `address`. */
function periods(rig: Rig, address: number): readonly number[] {
  const at = rig.tx.calls
    .filter((call) => call.method === 'readHoldingRegisters' && call.address === address)
    .map((call) => call.at);
  return at.slice(1, 3).map((time, i) => time - (at[i] ?? 0));
}

describe('what the units of a `modbus-io` line bind', () => {
  it('[15 §11] an accessory-shaped definition binds with no `unipi.sectionWatchdog`', async () => {
    const rig = await start(
      definition('iaq', {
        handshake: 'none',
        blocks: [block('temp', 'inputReg', 0, 2, 'slow')],
        features: [
          { kind: 'sensor.temp', count: 1, value: { inputReg: { addr: 0, encoding: 'float32' } } },
        ],
      }),
    );
    // 21.5 as float32, the low word first.
    rig.tx.unit(1, { inputRegisters: { 0: 0, 1: 0x41ac } });

    await rig.run(line([[1, 'iaq']]));
    await rig.advance(1000);

    expect([...(await tails(rig))].sort()).toEqual(['1.sensor.temp.01', '1.typeInfo']);
    expect(await rig.get('1.sensor.temp.01')).toMatchObject({ value: 21.5 });
  });

  it('[15 §11] an `xG18`-shaped definition binds like any accessory', async () => {
    const rig = await start(
      definition('xg18', {
        blocks: [block('temp', 'holdingReg', 1, 8, 'slow')],
        features: [
          {
            kind: 'sensor.temp',
            count: 8,
            value: { holdingReg: { addr: 1, encoding: 'int16' }, scale: 0.01 },
          },
        ],
      }),
    );
    rig.tx.unit(1, {
      holdingRegisters: Object.fromEntries(
        Array.from({ length: 8 }, (_, i) => [1 + i, 2100 + 100 * i]),
      ),
    });

    await rig.run(line([[1, 'xg18']]));
    await rig.advance(1000);

    const sensors = Array.from({ length: 8 }, (_, i) => `1.sensor.temp.0${String(i + 1)}`);
    expect([...(await tails(rig))].sort()).toEqual([...sensors, '1.typeInfo']);
    for (const [i, sensor] of sensors.entries()) {
      const body = await rig.get(sensor);
      expect(body).toHaveProperty('value');
      expect(Reflect.get(Object(body), 'value')).toBeCloseTo(21 + i, 2);
    }
  });

  it('[15 §11] two units of one definition bind without a duplicate tail, each under `<unit>.`', async () => {
    const rig = await start(definition('box'));
    addUnit(rig.tx, 7).holdingRegisters.set(100, 0);

    await rig.run(
      line([
        [1, 'box'],
        [7, 'box'],
      ]),
    );
    await rig.advance(1000);

    expect([...(await tails(rig))].sort()).toEqual([
      '1.acme.flag.01',
      '1.typeInfo',
      '7.acme.flag.01',
      '7.typeInfo',
    ]);
    expect(await rig.get('1.acme.flag.01')).toBe(true);
    expect(await rig.get('7.acme.flag.01')).toBe(false);
  });

  it('[15 §4] the group of a unit is labelled `Unit <unit> · <definition name>`', async () => {
    const rig = await start(definition('box'), definition('other'));

    await rig.run(
      line([
        [1, 'box'],
        [2, 'other'],
      ]),
    );

    const { groups } = await introspection(rig);
    for (const [unit, label] of [
      ['1', 'Unit 1 · Acme box'],
      ['2', 'Unit 2 · Acme other'],
    ] as const) {
      expect(groups).toHaveProperty([unit, 'label']);
      expect(JSON.stringify(Reflect.get(Object(groups), unit))).toContain(label);
    }
  });

  it.each<[string, Readonly<Record<string, number>> | undefined, number, number]>([
    ['the defaults are `fast` 200 and `slow` 5000 ms', undefined, 200, 5000],
    ['`rates:` overrides `fast` only', { fast: 50 }, 50, 5000],
    ['`rates:` overrides `slow` only', { slow: 1000 }, 200, 1000],
  ])('[15 §5] %s', async (_, rates, fast, slow) => {
    const rig = await start(rated(['fast', 'slow']));
    rig.tx.unit(1).holdingRegisters.set(101, 0);

    await rig.run(line([[1, 'box']], rates === undefined ? {} : { rates }));
    await rig.advance(16_000);

    expect(periods(rig, 100)).toEqual([fast, fast]);
    expect(periods(rig, 101)).toEqual([slow, slow]);
  });

  it('[15 §5] a rate of its own name in `rates:` is used', async () => {
    const rig = await start(rated(['turbo']));

    await rig.run(line([[1, 'box']], { rates: { turbo: 70 } }));
    await rig.advance(1000);

    expect(periods(rig, 100)).toEqual([70, 70]);
  });
});
