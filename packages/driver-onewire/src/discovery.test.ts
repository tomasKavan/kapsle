import { isDriverKitIntrospection } from '@kapsle/module-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { FakeOwserver } from './testing/fake-owserver.js';
import {
  adopt,
  body,
  boot,
  cleanUp,
  discover,
  DS18B20,
  DS2438,
  MANUAL,
  pass,
  refs,
  remove,
  send,
  type Built,
} from './testing/onewire-fixtures.js';

afterEach(cleanUp);

const THERMOMETER = '28.67C6697351FF';
const MULTI = '26.49A3F1000000';
const UNKNOWN = '3A.1122334455FF';
const ids = { thermometer: '2867C6697351FF', multi: '2649A3F1000000', unknown: '3A1122334455FF' };

const bus = (...devices: string[]): FakeOwserver => {
  const fake = new FakeOwserver();
  for (const device of devices) fake.device(device, {});
  return fake;
};

async function introspection(built: Built) {
  const answer = body(await send(built, 'GET', '$introspect'));
  if (!isDriverKitIntrospection(answer)) throw new Error('not an introspection');
  return answer;
}

describe('discover', () => {
  it('[16 §10] a known family answers its definition and features', async () => {
    const built = await boot({ bus: bus(THERMOMETER) });

    expect(await discover(built)).toEqual([
      {
        romId: ids.thermometer,
        familyCode: '28',
        present: true,
        adopted: false,
        definition: {
          id: DS18B20.id,
          name: DS18B20.name,
          features: [{ attribute: 'temperature', kind: 'sensor.temp', enabled: true }],
        },
      },
    ]);
  });

  it('[16 §5] a `disabled` feature answers `enabled: false`, the others `true`', async () => {
    const built = await boot({ bus: bus(MULTI) });

    expect(await discover(built)).toEqual([
      expect.objectContaining({
        definition: {
          id: DS2438.id,
          name: DS2438.name,
          features: [
            { attribute: 'temperature', kind: 'sensor.temp', enabled: true },
            { attribute: 'VDD', kind: 'sensor.voltage', enabled: true },
            { attribute: 'HIH4000/humidity', kind: 'sensor.humidity', enabled: false },
          ],
        },
      }),
    ]);
  });

  it('[16 §10] an unknown family is listed without a definition', async () => {
    const built = await boot({ bus: bus(UNKNOWN) });

    expect(await discover(built)).toStrictEqual([
      { romId: ids.unknown, familyCode: '3A', present: true, adopted: false },
    ]);
  });

  it('[16 §5] a ROM id is answered without the dot, with its family code', async () => {
    const built = await boot({ bus: bus(THERMOMETER) });

    expect(await discover(built)).toEqual([
      expect.objectContaining({ romId: '2867C6697351FF', familyCode: '28' }),
    ]);
  });

  it('[16 §5] `discover` is a method with effect `mutates`', async () => {
    const built = await boot();

    const { devices, kinds } = await introspection(built);

    const device = devices.find((ref) => ref.tail === 'discover');
    expect(device).toBeDefined();
    expect(kinds[device?.kind ?? '']?.fields['@']).toMatchObject({
      shape: 'method',
      effect: 'mutates',
    });
  });

  it('[16 §5] `discover` binds nothing', async () => {
    const built = await boot({ bus: bus(THERMOMETER, MULTI) });
    const before = (await introspection(built)).devices.map((ref) => ref.tail);

    await discover(built);

    const after = (await introspection(built)).devices.map((ref) => ref.tail);
    expect(after).toEqual(before);
    expect(after.filter((at) => /^2[68]/.test(at))).toEqual([]);
  });

  it.each([
    ['every 60 s by default', MANUAL, 60_000],
    ['as `discovery.intervalMs` says', { ...MANUAL, discovery: { intervalMs: 5_000 } }, 5_000],
  ])('[16 §5] discovery runs %s', async (_what, config, every) => {
    const fake = bus();
    const built = await boot({ bus: fake }, config);
    const dir = vi.spyOn(fake, 'dir');

    await pass(built, every - 1);
    expect(dir).not.toHaveBeenCalled();
    await pass(built, 1);
    expect(dir).toHaveBeenCalledTimes(1);
    await pass(built, every);
    expect(dir).toHaveBeenCalledTimes(2);
  });
});

describe('the candidate list', () => {
  it('[16 §5.1] a new device appears and a removed one leaves after the next scan', async () => {
    const fake = bus(THERMOMETER);
    const built = await boot({ bus: fake });
    await discover(built);

    fake.remove(THERMOMETER);
    fake.device(MULTI, {});
    await pass(built, 60_000);

    expect(await refs(built)).toEqual([ids.multi]);
  });

  it('[16 §5.1] `$refs onewire.candidate` lists the same devices without a scan', async () => {
    const fake = bus(THERMOMETER, UNKNOWN);
    const built = await boot({ bus: fake });
    await discover(built);
    fake.device(MULTI, {});
    const dir = vi.spyOn(fake, 'dir');

    expect(await refs(built)).toEqual([ids.thermometer, ids.unknown]);
    expect(dir).not.toHaveBeenCalled();
  });

  it('[16 §5.1] `$refs` honours `resolved` and `adopted`', async () => {
    const built = await boot({ bus: bus(THERMOMETER, UNKNOWN) });
    await discover(built);

    expect(await refs(built, { resolved: true })).toEqual([ids.thermometer]);
    expect(await refs(built, { adopted: true })).toEqual([]);
  });
});

describe('adopted candidates', () => {
  it('[16 §5] an adopted device is listed as such; off the bus: still listed, not `present`', async () => {
    const fake = bus(THERMOMETER);
    const built = await boot({ bus: fake });
    await adopt(built, { romId: ids.thermometer });

    expect(await discover(built)).toEqual([
      expect.objectContaining({ romId: ids.thermometer, present: true, adopted: true }),
    ]);

    fake.remove(THERMOMETER);

    expect(await discover(built)).toEqual([
      expect.objectContaining({ romId: ids.thermometer, present: false, adopted: true }),
    ]);
  });

  it('[16 §5] `$refs` with `adopted` lists adopted devices only, `resolved` no unresolved one', async () => {
    const built = await boot({ bus: bus(THERMOMETER, MULTI, UNKNOWN) });
    await adopt(built, { romId: ids.thermometer });

    expect(await refs(built, { adopted: true })).toEqual([ids.thermometer]);
    expect(await refs(built, { resolved: true })).toEqual([ids.multi, ids.thermometer]);

    body(await remove(built, ids.thermometer));

    expect(await refs(built, { adopted: true })).toEqual([]);
  });

  it('[16 §5.1] `enabled` of a feature is as `store` left it', async () => {
    const built = await boot({ bus: bus(MULTI) });

    await adopt(built, {
      romId: ids.multi,
      endpoints: { VDD: { enabled: false }, 'HIH4000/humidity': { enabled: true } },
    });

    const definition: unknown = expect.objectContaining({
      features: [
        { attribute: 'temperature', kind: 'sensor.temp', enabled: true },
        { attribute: 'VDD', kind: 'sensor.voltage', enabled: false },
        { attribute: 'HIH4000/humidity', kind: 'sensor.humidity', enabled: true },
      ],
    });
    expect(await discover(built)).toEqual([expect.objectContaining({ definition })]);
  });
});
