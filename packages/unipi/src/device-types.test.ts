import { readFileSync } from 'node:fs';

import { createKit, isDeviceType, polled, Values } from '@kapsle/module-sdk';
import { FakePluginRegistry } from '@kapsle/module-sdk/testing';
import type {
  DevicePlugin,
  EndpointType,
  OptionalEndpointType,
  ValueType,
} from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import {
  unipiAi,
  unipiAo,
  unipiDi,
  unipiDo,
  unipiInfo,
  unipiLed,
  unipiLedLevel,
  unipiPwmOpt,
  unipiRo,
  unipiSectionWatchdog,
  unipiStorage,
  unipiUptime,
} from './index.js';

type Field = EndpointType<unknown, unknown, string> | OptionalEndpointType;
type Fields = Readonly<Record<string, Field>>;

/** Id, export name, factory and field names of the `unipi.*` devices (12 §11). */
const DEVICES = [
  ['unipi.di', 'unipiDi', unipiDi, ['@', 'debounce', 'directSwitch']],
  ['unipi.do', 'unipiDo', unipiDo, ['@']],
  ['unipi.ro', 'unipiRo', unipiRo, ['@']],
  ['unipi.led', 'unipiLed', unipiLed, ['@']],
  ['unipi.ai', 'unipiAi', unipiAi, ['@', 'inputMode']],
  ['unipi.ao', 'unipiAo', unipiAo, ['@']],
  [
    'unipi.sectionWatchdog',
    'unipiSectionWatchdog',
    unipiSectionWatchdog,
    ['enabled', 'rebootDetected', 'reset', 'saveConfig', 'timeoutMs'],
  ],
  ['unipi.pwmOpt', 'unipiPwmOpt', unipiPwmOpt, ['cycle', 'prescaler']],
  [
    'unipi.info',
    'unipiInfo',
    unipiInfo,
    ['firmwareId', 'firmwareVersion', 'hardwareId', 'serial', 'vref'],
  ],
  [
    'unipi.storage',
    'unipiStorage',
    unipiStorage,
    ['eraseCyclesPct', 'goodBlocksPct', 'powerCycles', 'vendor1', 'vendor2', 'vendor3'],
  ],
  ['unipi.uptime', 'unipiUptime', unipiUptime, ['@']],
  ['unipi.ledLevel', 'unipiLedLevel', unipiLedLevel, ['@']],
] as const;

async function fieldsOf<F extends Fields>(factory: DevicePlugin<F>): Promise<Fields> {
  const type = await factory(createKit('device'));
  return type.fields;
}

/** A field that a driver must bind. */
function required(fields: Fields, key: string): EndpointType<unknown, unknown, string> {
  const field = fields[key];
  if (field === undefined || 'optional' in field) throw new Error(`no required field "${key}"`);
  return field;
}

/** A field that a driver may leave unbound. */
function optionalField(fields: Fields, key: string): EndpointType<unknown, unknown, string> {
  const field = fields[key];
  if (field === undefined || !('optional' in field)) throw new Error(`no optional field "${key}"`);
  return field.type;
}

/** What 12 §11 says of a `reading`: its members, and whether it is subscribeable. */
function readingOf(members: Record<string, ValueType<unknown>>, subscribe = false) {
  return { shape: 'reading', subscribe, schema: polled(members).schema };
}

/** What 12 §11 says of a `channel`. */
function channelOf(value: ValueType<unknown>, subscribe = false) {
  return { shape: 'channel', subscribe, schema: value.schema };
}

/** The parts of a value field that 12 §11 states, to compare exactly. */
function summary(type: EndpointType<unknown, unknown, string>) {
  if (type.shape === 'method') throw new Error('a method has no value');
  return { shape: type.shape, subscribe: type.subscribe, schema: type.schema };
}

/** For the fields where the design gives a format and no unit. */
function withoutUnit(type: EndpointType<unknown, unknown, string>): unknown {
  return JSON.parse(
    JSON.stringify(summary(type), (key, value: unknown) => (key === 'unit' ? undefined : value)),
  );
}

function member(value: unknown, key: string): unknown {
  return new Map<string, unknown>(Object.entries(value ?? {})).get(key);
}

/** The `device` entries of the package manifest. */
function deviceEntries(): unknown[] {
  const file = new URL('../package.json', import.meta.url);
  const json: unknown = JSON.parse(readFileSync(file, 'utf8'));
  const contributes = member(member(json, 'kapsle'), 'contributes');
  const entries: unknown[] = Array.isArray(contributes) ? contributes : [];
  return entries.filter((entry) => member(entry, 'kind') === 'device');
}

const none = Values.struct({});
const volts = (max: number) => Values.struct({ value: Values.float32({ unit: 'V', min: 0, max }) });
const milliamps = Values.struct({ value: Values.float32({ unit: 'mA', min: 0, max: 20 }) });
const ohms = (max: number) => Values.struct({ value: Values.float32({ unit: 'Ω', min: 0, max }) });
const driven = { voltage10: volts(10), voltage2_5: volts(2.5), current20: milliamps };

describe('unipi device types', () => {
  it('[12 §11] the manifest contributes exactly the 12 unipi.* devices', () => {
    const entries = deviceEntries();

    expect(entries).toHaveLength(DEVICES.length);
    expect(entries).toEqual(
      expect.arrayContaining(
        DEVICES.map(([id, name]) => ({
          kind: 'device',
          id,
          path: './dist/device-types.js',
          export: name,
        })),
      ),
    );
  });

  it.each(DEVICES)(
    '[12 §11] %s is a DeviceType under its id, resolves through a registry and has its fields',
    async (id, _name, factory, keys) => {
      const plugins = new FakePluginRegistry().add(
        'device',
        id,
        await factory(createKit('device')),
      );

      const type = isDeviceType(await plugins.resolve('device', id), id);

      expect(Object.keys(type.fields).sort()).toEqual([...keys]);
    },
  );

  it('[12 §11] there is no unipi.lteConn', () => {
    const ids = deviceEntries().map((entry) => member(entry, 'id'));

    expect(ids.sort()).toEqual(DEVICES.map(([id]) => id).sort());
    expect(ids).not.toContain('unipi.lteConn');
  });

  it('[12 §11.1] unipi.di has a value with a counter, a debounce time and an optional direct switch', async () => {
    const fields = await fieldsOf(unipiDi);

    expect(summary(required(fields, '@'))).toEqual(
      readingOf({ value: Values.bool(), counter: Values.uint32() }, true),
    );
    expect(summary(required(fields, 'debounce'))).toEqual(channelOf(Values.uint16({ unit: 'ms' })));
    expect(summary(optionalField(fields, 'directSwitch'))).toEqual(
      channelOf(
        Values.struct({ enable: Values.bool(), polarity: Values.bool(), toggle: Values.bool() }),
      ),
    );
  });

  it('[12 §11.1] unipi.do is a channel of an on/off value or a PWM duty', async () => {
    const value = Values.union('mode', {
      bool: Values.struct({ value: Values.bool() }),
      pwm: Values.struct({ value: Values.uint16() }),
    });

    const type = required(await fieldsOf(unipiDo), '@');

    expect(summary(type)).toEqual(channelOf(value, true));
    expect(type).not.toHaveProperty('setSchema');
  });

  it.each([
    ['unipi.ro', unipiRo],
    ['unipi.led', unipiLed],
  ])('[12 §11.1] %s is a bool channel with subscribe', async (_id, factory) => {
    const type = required(await fieldsOf(factory), '@');

    expect(summary(type)).toEqual(channelOf(Values.bool(), true));
    expect(type).not.toHaveProperty('setSchema');
  });

  it("[12 §11.1] unipi.ai '@' is a reading of the value of one of six modes", async () => {
    const value = Values.union('mode', {
      off: none,
      ...driven,
      resistance3w: ohms(2_000),
      resistance2w: ohms(100_000),
    });

    expect(summary(required(await fieldsOf(unipiAi), '@'))).toEqual(readingOf({ value }, true));
  });

  it('[12 §11.1] unipi.ai inputMode is a channel of the six mode names, without subscribe', async () => {
    const mode = Values.union('mode', {
      off: none,
      voltage10: none,
      voltage2_5: none,
      current20: none,
      resistance3w: none,
      resistance2w: none,
    });

    const type = required(await fieldsOf(unipiAi), 'inputMode');

    expect(summary(type)).toEqual(channelOf(mode));
    expect(type).not.toHaveProperty('setSchema');
  });

  it('[12 §11.1] unipi.ao is a channel of four modes with their units and limits', async () => {
    const value = Values.union('mode', { ...driven, resistance: ohms(2_000) });

    expect(summary(required(await fieldsOf(unipiAo), '@'))).toEqual(channelOf(value, true));
  });

  it('[12 §11.1] unipi.ao takes no value for resistance and a value for the other modes', async () => {
    const set = Values.union('mode', { ...driven, resistance: none });

    expect(required(await fieldsOf(unipiAo), '@')).toHaveProperty('setSchema', set.schema);
  });

  it('[12 §11.2] unipi.sectionWatchdog has an enabled switch, a reboot flag and a timeout', async () => {
    const fields = await fieldsOf(unipiSectionWatchdog);

    expect(summary(required(fields, 'enabled'))).toEqual(channelOf(Values.bool()));
    expect(summary(required(fields, 'rebootDetected'))).toEqual(
      readingOf({ value: Values.bool() }, true),
    );
    expect(withoutUnit(required(fields, 'timeoutMs'))).toEqual(channelOf(Values.uint16()));
  });

  it('[12 §11.2] unipi.sectionWatchdog saveConfig and reset are methods that mutate, without args or result', async () => {
    const fields = await fieldsOf(unipiSectionWatchdog);

    for (const key of ['saveConfig', 'reset']) {
      const type = required(fields, key);
      expect(type).toMatchObject({
        shape: 'method',
        effect: 'mutates',
        resultSchema: Values.void.schema,
      });
      expect(type).not.toHaveProperty('argsSchema');
    }
  });

  it('[12 §11.2] unipi.pwmOpt has a prescaler and a cycle channel', async () => {
    const fields = await fieldsOf(unipiPwmOpt);

    expect(summary(required(fields, 'prescaler'))).toEqual(channelOf(Values.uint16()));
    expect(summary(required(fields, 'cycle'))).toEqual(channelOf(Values.uint16()));
    expect(fields).not.toHaveProperty('@');
  });

  it('[12 §11.2] unipi.info reads the identification of a board', async () => {
    const fields = await fieldsOf(unipiInfo);

    for (const key of ['firmwareVersion', 'firmwareId', 'hardwareId', 'vref']) {
      expect(summary(required(fields, key)), key).toEqual(readingOf({ value: Values.uint16() }));
    }
    expect(summary(required(fields, 'serial'))).toEqual(readingOf({ value: Values.uint32() }));
    expect(fields).not.toHaveProperty('@');
  });

  it('[12 §11.2] unipi.storage reads the wear, with optional power cycles and vendor values', async () => {
    const fields = await fieldsOf(unipiStorage);
    const expected = readingOf({ value: Values.uint16() });

    for (const key of ['eraseCyclesPct', 'goodBlocksPct']) {
      expect(withoutUnit(required(fields, key)), key).toEqual(expected);
    }
    for (const key of ['powerCycles', 'vendor1', 'vendor2', 'vendor3']) {
      expect(withoutUnit(optionalField(fields, key)), key).toEqual(expected);
    }
    expect(fields).not.toHaveProperty('@');
  });

  it('[12 §11.3] unipi.uptime is a float32 reading with subscribe', async () => {
    const type = required(await fieldsOf(unipiUptime), '@');

    expect(withoutUnit(type)).toEqual(readingOf({ value: Values.float32() }, true));
  });

  it('[12 §11.3] unipi.ledLevel is a level channel of 1–100 %', async () => {
    const level = Values.uint16({ unit: '%', min: 1, max: 100 });

    expect(summary(required(await fieldsOf(unipiLedLevel), '@'))).toEqual(channelOf(level));
  });
});
