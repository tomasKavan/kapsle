import { afterEach, describe, expect, it } from 'vitest';

import { FakeOwserver } from './testing/fake-owserver.js';
import {
  adopt,
  body,
  boot,
  cleanUp,
  introspect,
  pass,
  remove,
  send,
  sensors,
  store,
  type Built,
} from './testing/onewire-fixtures.js';

afterEach(cleanUp);

const THERMOMETER = '28.67C6697351FF';
const MULTI = '26.49A3F1000000';
const ID = '2867C6697351FF';
const MID = '2649A3F1000000';
const HIH = 'HIH4000/humidity';

/** Both chips on the bus, with a value for every attribute. */
const bus = (): FakeOwserver =>
  new FakeOwserver()
    .device(THERMOMETER, { temperature: 21.5 })
    .device(MULTI, { temperature: 19.25, VDD: 4.75, [HIH]: 40.5 });

/** The group of each device whose tail starts with `romId`. */
async function groupsOfTails(built: Built, romId: string): Promise<unknown[]> {
  const { devices } = await introspect(built);
  return devices.filter((device) => device.tail.startsWith(romId)).map((device) => device.group);
}

describe('binding', () => {
  it('[16 §6] a chip with one feature binds the bare ROM id, of the kind of the feature', async () => {
    const built = await boot({ bus: bus() });

    await adopt(built, { romId: ID });

    expect(await sensors(built)).toEqual([`${ID} sensor.temp`]);
  });

  it('[16 §6] a chip with more binds `<ROM id>.<attribute>`', async () => {
    const built = await boot({ bus: bus() });

    await adopt(built, { romId: MID, endpoints: { [HIH]: { enabled: true } } });

    expect(await sensors(built)).toEqual([
      `${MID}.${HIH} sensor.humidity`,
      `${MID}.VDD sensor.voltage`,
      `${MID}.temperature sensor.temp`,
    ]);
  });

  it('[16 §6] `GET` answers what was read of that attribute', async () => {
    const built = await boot({ bus: bus() });
    await adopt(built, { romId: MID, endpoints: { [HIH]: { enabled: true } } });

    await pass(built, 60_000);

    for (const [attribute, value] of [
      ['temperature', 19.25],
      ['VDD', 4.75],
      [HIH, 40.5],
    ] as const) {
      expect(body(await send(built, 'GET', `${MID}.${attribute}`))).toMatchObject({ value });
    }
  });
});

describe('groups', () => {
  it('[16 §6] each adopted chip is a group without a parent, named by label or family', async () => {
    const built = await boot({ bus: bus() });

    await adopt(built, { romId: MID }, { romId: ID, label: 'Boiler room' });

    const { groups } = await introspect(built);
    expect(groups).toMatchObject({
      [MID]: { label: { en: `DS2438 · ${MID}` } },
      [ID]: { label: { en: 'Boiler room' } },
    });
    expect(groups).not.toHaveProperty([MID, 'parent']);
    expect(groups).not.toHaveProperty([ID, 'parent']);
    expect(await groupsOfTails(built, MID)).toEqual([MID, MID]);
    expect(await groupsOfTails(built, ID)).toEqual([ID]);
  });

  it('[16 §6] a later `label` relabels the group and `remove` removes it', async () => {
    const built = await boot({ bus: bus() });
    await adopt(built, { romId: MID });

    body(await store(built, { romId: MID, label: 'Cellar' }));

    expect((await introspect(built)).groups).toMatchObject({ [MID]: { label: { en: 'Cellar' } } });
    expect(await groupsOfTails(built, MID)).toEqual([MID, MID]);

    body(await remove(built, MID));

    expect((await introspect(built)).groups).not.toHaveProperty(MID);
  });

  it('[16 §6] `discover`, `store` and `remove` are in the `driver` group', async () => {
    const built = await boot();

    const { devices, groups } = await introspect(built);

    expect(groups).toHaveProperty('driver');
    for (const method of ['discover', 'store', 'remove']) {
      expect(devices.find((device) => device.tail === method)?.group).toBe('driver');
    }
  });
});
