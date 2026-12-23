import { readFileSync } from 'node:fs';

import { createKit, isDeviceType, polled, tail, Values } from '@kapsle/module-sdk';
import { fakeContext, FakePluginRegistry } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { createDriverKit } from './create-driver-kit.js';
import type { DeviceFields } from './device-fields.js';
import {
  sensorAbsHumidity,
  sensorCo2,
  sensorDewPoint,
  sensorHumidity,
  sensorLux,
  sensorPressure,
  sensorTemp,
  sensorVocAccuracy,
  sensorVocCo2Eq,
  sensorVocIndex,
  sensorVoltage,
  type SensorScalar,
} from './sensor-types.js';

/** Id, export name and factory of the `sensor.*` kinds with one number (09 §3.14). */
const SCALARS = [
  ['sensor.humidity', 'sensorHumidity', sensorHumidity],
  ['sensor.dewPoint', 'sensorDewPoint', sensorDewPoint],
  ['sensor.absHumidity', 'sensorAbsHumidity', sensorAbsHumidity],
  ['sensor.co2', 'sensorCo2', sensorCo2],
  ['sensor.vocIndex', 'sensorVocIndex', sensorVocIndex],
  ['sensor.vocAccuracy', 'sensorVocAccuracy', sensorVocAccuracy],
  ['sensor.vocCo2Eq', 'sensorVocCo2Eq', sensorVocCo2Eq],
  ['sensor.lux', 'sensorLux', sensorLux],
  ['sensor.pressure', 'sensorPressure', sensorPressure],
  ['sensor.voltage', 'sensorVoltage', sensorVoltage],
] as const;

const ALL = [['sensor.temp', 'sensorTemp', sensorTemp], ...SCALARS] as const;

const build = (factory: (typeof ALL)[number][2]) => factory(createKit('device'));

describe('sensor types', () => {
  it('[09 §3.14] the package manifest contributes exactly the 11 sensor.* devices', () => {
    const file = new URL('../package.json', import.meta.url);
    const json: unknown = JSON.parse(readFileSync(file, 'utf8'));

    expect(json).toHaveProperty('kapsle.manifest', 2);
    expect(json).toHaveProperty('kapsle.contributes.length', ALL.length);
    for (const [id, name] of ALL) {
      expect(json).toHaveProperty(
        'kapsle.contributes',
        expect.arrayContaining([
          { kind: 'device', id, path: './dist/sensor-types.js', export: name },
        ]),
      );
    }
  });

  it.each(ALL)('[09 §3.14] %s passes isDeviceType under its id', async (id, _name, factory) => {
    const type = await build(factory);

    expect(isDeviceType(type, id)).toBe(type);
  });

  it.each(ALL)(
    '[09 §3.14] %s resolves through a registry and binds',
    async (id, _name, factory) => {
      const plugins = new FakePluginRegistry().add('device', id, await build(factory));
      const ctx = fakeContext({ plugins });
      const kit = createDriverKit(ctx);

      const type = await kit.resolveDeviceKind<SensorScalar>(id);
      const bound = kit.bindDevice(tail('s'), type, { '@': {} });

      expect(bound.kind).toBe(id);
      expect(ctx.fatal).toEqual([]);
    },
  );

  it('[09 §3.14] sensor.temp has a °C value, an optional valid and an optional interval', async () => {
    const { fields } = await sensorTemp(createKit('device'));

    expect(Object.keys(fields).sort()).toEqual(['@', 'intervalS', 'valid']);
    expect(fields['@'].schema).toEqual(polled({ value: Values.float32({ unit: '°C' }) }).schema);
    expect(fields.valid.optional).toBe(true);
    expect(fields.valid.type.schema).toEqual(polled({ value: Values.bool() }).schema);
    expect(fields.intervalS.optional).toBe(true);
    expect(fields.intervalS.type.shape).toBe('channel');
    expect(fields.intervalS.type).toHaveProperty('schema', Values.uint16({ unit: 's' }).schema);
  });

  it.each(SCALARS)("[09 §3.14] %s has '@' { value: float32 } only", async (_id, _name, factory) => {
    const { fields } = await factory(createKit('device'));

    expect(Object.keys(fields)).toEqual(['@']);
    expect(fields['@'].schema).toEqual(polled({ value: Values.float32() }).schema);
  });

  it.each(ALL)(
    '[09 §3.14] every field of %s but intervalS is a polled reading with subscribe',
    async (_id, _name, factory) => {
      const { fields } = await build(factory);

      const read = Object.entries<DeviceFields[string]>(fields)
        .filter(([key]) => key !== 'intervalS')
        .map(([, field]) => ('optional' in field ? field.type : field));

      const stamp = Values.struct({ readAt: Values.timestamp(), stale: Values.bool() });
      expect(read).not.toEqual([]);
      for (const type of read) {
        expect(type).toMatchObject({
          shape: 'reading',
          subscribe: true,
          schema: {
            type: 'struct',
            fields: { polled: stamp.schema },
          },
        });
      }
    },
  );
});
