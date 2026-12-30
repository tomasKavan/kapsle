import { afterEach, describe, expect, it } from 'vitest';

import { FakeOwserver } from './testing/fake-owserver.js';
import {
  adopt,
  body,
  boot,
  cleanUp,
  discover,
  DS18B20,
  introspect,
  pass,
  refs,
  remove,
  send,
  sensors,
  stop,
  store,
  type Built,
} from './testing/onewire-fixtures.js';

afterEach(cleanUp);

const THERMOMETER = '28.67C6697351FF';
const MULTI = '26.49A3F1000000';
const ID = '2867C6697351FF';
const MID = '2649A3F1000000';
const HIH = 'HIH4000/humidity';
const BOTH = [`${MID}.VDD sensor.voltage`, `${MID}.temperature sensor.temp`];

const badPayload = { ok: false, error: { kind: 'bad-payload' } };

/** Both chips on the bus, with a value for every attribute. */
const bus = (): FakeOwserver =>
  new FakeOwserver()
    .device(THERMOMETER, { temperature: 21.5 })
    .device(MULTI, { temperature: 19.25, VDD: 4.75, [HIH]: 40.5 });

const record = (built: Built, romId: string): unknown => built.kv.data.get(`adopted.${romId}`);

async function expectNothingAdopted(built: Built): Promise<void> {
  expect(await sensors(built)).toEqual([]);
  expect([...built.kv.data.keys()]).toEqual([]);
}

describe('ROM ids', () => {
  it('[16 §5] the dotted form is used towards `owserver` only', async () => {
    const built = await boot({ bus: bus() });

    expect(await discover(built)).toContainEqual(expect.objectContaining({ romId: ID }));
    body(await store(built, { romId: ID }));
    await pass(built, 60_000);

    expect(await sensors(built)).toEqual([`${ID} sensor.temp`]);
    expect(Object.keys((await introspect(built)).groups ?? {})).toContain(ID);
    expect([...built.kv.data.keys()]).toEqual([`adopted.${ID}`]);
    expect(built.bus.reads).toContainEqual({ romId: THERMOMETER, attribute: 'temperature' });
    expect(built.bus.reads.map(({ romId }) => romId)).not.toContain(ID);
  });
});

describe('refusals', () => {
  it.each([
    ['not in the list', '28FFFFFFFFFFFF'],
    ['unresolved', '3A1122334455FF'],
  ])('[16 §5.1] `store` of a ROM id that is %s is refused', async (_what, romId) => {
    const built = await boot({ bus: bus().device('3A.1122334455FF', {}) });
    await discover(built);

    expect(await store(built, { romId })).toMatchObject(badPayload);
    await expectNothingAdopted(built);

    body(await store(built, { romId: ID }));
  });

  it('[16 §5.1] `remove` of a ROM id that is not adopted is refused', async () => {
    const built = await boot({ bus: bus() });
    await discover(built);

    expect(await remove(built, ID)).toMatchObject(badPayload);

    body(await store(built, { romId: ID }));
    body(await remove(built, ID));
    expect(await remove(built, ID)).toMatchObject(badPayload);
  });

  it('[16 §5.1] `store` with an attribute the chip lacks is refused', async () => {
    const built = await boot({ bus: bus() });
    await discover(built);

    const res = await store(built, { romId: MID, endpoints: { VAD: { enabled: true } } });

    expect(res).toMatchObject(badPayload);
    await expectNothingAdopted(built);
    body(await store(built, { romId: MID, endpoints: { VDD: { enabled: true } } }));
  });

  it('[16 §5.1] `store` with `scanFactor: 0` is refused', async () => {
    const built = await boot({ bus: bus() });
    await discover(built);

    const res = await store(built, { romId: MID, endpoints: { VDD: { scanFactor: 0 } } });

    expect(res).toMatchObject(badPayload);
    await expectNothingAdopted(built);
    body(await store(built, { romId: MID, endpoints: { VDD: { scanFactor: 1 } } }));
  });

  it('[16 §5.1] `store` and `remove` succeed with `owserver` down, also off the bus', async () => {
    const fake = bus();
    const built = await boot({ bus: fake });
    await adopt(built, { romId: ID });
    fake.remove(THERMOMETER);
    await discover(built);
    fake.down();

    body(await store(built, { romId: ID, label: 'Gone' }));
    body(await store(built, { romId: MID }));
    body(await remove(built, ID));

    expect(await sensors(built)).toEqual(BOTH);
    expect([...built.kv.data.keys()]).toEqual([`adopted.${MID}`]);
  });

  it('[16 §5] `store` and `remove` are methods with effect `mutates`', async () => {
    const built = await boot({ bus: bus() });
    await adopt(built, { romId: ID });
    body(await remove(built, ID));

    const { devices, kinds } = await introspect(built);

    for (const method of ['store', 'remove']) {
      const device = devices.find((ref) => ref.tail === method);
      expect(kinds[device?.kind ?? '']?.fields['@']).toMatchObject({
        shape: 'method',
        effect: 'mutates',
      });
    }
  });
});

describe('adoption', () => {
  it('[16 §5] nothing of a device is addressable before `store`', async () => {
    const built = await boot({ bus: bus() });
    await discover(built);
    await pass(built, 120_000);

    expect(await sensors(built)).toEqual([]);
    expect(await send(built, 'GET', ID)).toMatchObject({
      ok: false,
      error: { kind: 'unknown-address' },
    });
    expect(built.bus.reads).toEqual([]);

    body(await store(built, { romId: ID }));
    await pass(built, 60_000);

    expect(await send(built, 'GET', ID)).toMatchObject({ ok: true });
  });

  it('[16 §5] `store` without `endpoints` binds the features not `disabled`', async () => {
    const built = await boot({ bus: bus() });

    await adopt(built, { romId: MID });

    expect(await sensors(built)).toEqual(BOTH);
  });

  it('[16 §5] `endpoints` disables a default feature and enables a `disabled` one', async () => {
    const built = await boot({ bus: bus() });

    await adopt(built, {
      romId: MID,
      endpoints: { VDD: { enabled: false }, [HIH]: { enabled: true } },
    });

    expect(await sensors(built)).toEqual([
      `${MID}.${HIH} sensor.humidity`,
      `${MID}.temperature sensor.temp`,
    ]);
  });

  it('[16 §5] the record is `{ label?, endpoints? }` under `adopted.<ROM id>`', async () => {
    const built = await boot({ bus: bus() });
    const endpoints = { VDD: { enabled: false, scanFactor: 3 } };

    await adopt(built, { romId: MID, label: 'Boiler room', endpoints }, { romId: ID });

    expect(record(built, MID)).toStrictEqual({ label: 'Boiler room', endpoints });
    expect(record(built, ID)).toBeDefined();
    expect(record(built, ID)).not.toHaveProperty('label');
    expect(record(built, ID)).not.toHaveProperty('romId');
  });

  it('[16 §5] a second `store` merges into the record', async () => {
    const built = await boot({ bus: bus() });
    await adopt(built, {
      romId: MID,
      label: 'Boiler room',
      endpoints: { VDD: { scanFactor: 5 }, [HIH]: { enabled: true } },
    });

    body(await store(built, { romId: MID, endpoints: { VDD: { enabled: false } } }));

    expect(record(built, MID)).toEqual({
      label: 'Boiler room',
      endpoints: { VDD: { enabled: false, scanFactor: 5 }, [HIH]: { enabled: true } },
    });
  });

  it('[16 §5] a second `store` unbinds what it disables and binds what it enables', async () => {
    const built = await boot({ bus: bus() });
    await adopt(built, { romId: MID });

    body(
      await store(built, {
        romId: MID,
        endpoints: { VDD: { enabled: false }, [HIH]: { enabled: true } },
      }),
    );

    expect(await sensors(built)).toEqual([
      `${MID}.${HIH} sensor.humidity`,
      `${MID}.temperature sensor.temp`,
    ]);
  });

  it('[16 §5] `label` changes without touching `endpoints`', async () => {
    const built = await boot({ bus: bus() });
    const endpoints = { VDD: { enabled: false } };
    await adopt(built, { romId: MID, label: 'Old', endpoints });

    body(await store(built, { romId: MID, label: 'New' }));

    expect(record(built, MID)).toEqual({ label: 'New', endpoints });
    expect(await sensors(built)).toEqual([`${MID}.temperature sensor.temp`]);
  });

  it('[16 §5] `remove` unbinds every tail, deletes the record and stops the reads', async () => {
    const built = await boot({ bus: bus() });
    await adopt(built, { romId: MID });
    await pass(built, 60_000);
    expect(built.bus.reads.length).toBeGreaterThan(0);

    body(await remove(built, MID));
    const reads = built.bus.reads.length;
    await pass(built, 180_000);

    expect(await sensors(built)).toEqual([]);
    expect([...built.kv.data.keys()]).toEqual([]);
    expect(built.bus.reads.length).toBe(reads);
    expect(await discover(built)).toContainEqual(
      expect.objectContaining({ romId: MID, present: true, adopted: false }),
    );
  });
});

describe('restart', () => {
  it('[16 §5] an adopted device is bound again, with its label and endpoints', async () => {
    const first = await boot({ bus: bus() });
    await adopt(first, {
      romId: MID,
      label: 'Boiler room',
      endpoints: { VDD: { enabled: false }, [HIH]: { enabled: true } },
    });
    await stop(first);

    const built = await boot({ bus: first.bus, kv: first.kv });
    await pass(built, 60_000);

    expect(await sensors(built)).toEqual([
      `${MID}.${HIH} sensor.humidity`,
      `${MID}.temperature sensor.temp`,
    ]);
    expect((await introspect(built)).groups).toMatchObject({
      [MID]: { label: { en: 'Boiler room' } },
    });
    expect(body(await send(built, 'GET', `${MID}.${HIH}`))).toMatchObject({ value: 40.5 });
  });

  it('[16 §5] with `owserver` down it is bound, `unreachable` and not `present`', async () => {
    const first = await boot({ bus: bus() });
    await adopt(first, { romId: ID });
    await stop(first);
    first.bus.down();

    const built = await boot({ bus: first.bus, kv: first.kv });
    await pass(built, 120_000);

    expect(await sensors(built)).toEqual([`${ID} sensor.temp`]);
    expect(await send(built, 'GET', ID)).toMatchObject({
      ok: false,
      error: { kind: 'unreachable' },
    });
    expect(await refs(built, { adopted: true })).toEqual([ID]);

    first.bus.down(false);
    first.bus.remove(THERMOMETER);
    expect(await discover(built)).toContainEqual(
      expect.objectContaining({ romId: ID, present: false, adopted: true }),
    );
  });

  it('[16 §5] without its definition it is not bound, keeps the record and can be removed', async () => {
    const first = await boot({ bus: bus() });
    await adopt(first, { romId: MID, label: 'Boiler room' });
    await stop(first);

    const built = await boot({ bus: first.bus, kv: first.kv, chips: [DS18B20] });

    expect(await sensors(built)).toEqual([]);
    expect(record(built, MID)).toMatchObject({ label: 'Boiler room' });
    expect(await discover(built)).toContainEqual({
      romId: MID,
      familyCode: '26',
      present: true,
      adopted: true,
    });

    body(await remove(built, MID));

    expect([...built.kv.data.keys()]).toEqual([]);
    expect(built.ctx.fatal).toEqual([]);
  });
});

describe('round trip', () => {
  it('[16 §10] `store`, scan, `GET`, `remove`, `unknown-address`', async () => {
    const built = await boot({ bus: bus() });
    await adopt(built, { romId: ID });

    await pass(built, 60_000);
    expect(body(await send(built, 'GET', ID))).toEqual({
      value: 21.5,
      polled: { readAt: 60, stale: false },
    });

    body(await remove(built, ID));

    expect(await send(built, 'GET', ID)).toMatchObject({
      ok: false,
      error: { kind: 'unknown-address' },
    });
  });
});
