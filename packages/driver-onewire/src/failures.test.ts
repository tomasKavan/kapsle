import { afterEach, describe, expect, it, vi } from 'vitest';

import { FakeOwserver } from './testing/fake-owserver.js';
import {
  adopt,
  body,
  boot,
  cleanUp,
  pass,
  refs,
  send,
  sensors,
  store,
  unreachable,
  type Built,
} from './testing/onewire-fixtures.js';

afterEach(cleanUp);

const THERMOMETER = '28.67C6697351FF';
const MULTI = '26.49A3F1000000';
const ID = '2867C6697351FF';
const MID = '2649A3F1000000';
const TAILS = [`${MID}.VDD`, `${MID}.temperature`];

const down = { ok: false, error: { kind: 'unreachable' } };

/** Both devices adopted and read once. */
async function scanned(): Promise<Built> {
  const fake = new FakeOwserver()
    .device(THERMOMETER, { temperature: 21.5 })
    .device(MULTI, { temperature: 19.25, VDD: 4.75 });
  const built = await boot({ bus: fake });
  await adopt(built, { romId: ID }, { romId: MID });
  await pass(built, 60_000);
  return built;
}

describe('a device that stops answering', () => {
  it('[16 §8] every enabled endpoint is `unreachable` and listed in `$unreachable`', async () => {
    const built = await scanned();
    built.bus.fail(MULTI);

    await pass(built, 60_000);
    // 16 §7: stale first, `unreachable` eventually.
    for (const at of TAILS) {
      const res = await send(built, 'GET', at);
      expect(res).toMatchObject(res.ok ? { body: { polled: { stale: true } } } : down);
    }

    await pass(built, 60_000);
    for (const at of TAILS) expect(await send(built, 'GET', at)).toMatchObject(down);
    expect(await unreachable(built)).toEqual(TAILS);
  });

  it('[16 §8] stays bound and listed as candidate', async () => {
    const built = await scanned();
    built.bus.fail(MULTI);

    await pass(built, 300_000);

    expect(await sensors(built)).toHaveLength(3);
    expect(await refs(built, { adopted: true })).toEqual([MID, ID]);
    expect(await unreachable(built)).toEqual(TAILS);
  });

  it('[16 §8] the other device answers fresh and unchanged', async () => {
    const built = await scanned();
    built.bus.fail(MULTI);

    await pass(built, 300_000);

    expect(await send(built, 'GET', `${MID}.VDD`)).toMatchObject(down);
    expect(body(await send(built, 'GET', ID))).toEqual({
      value: 21.5,
      polled: { readAt: 360, stale: false },
    });
  });

  it('[16 §7] a read that never answers does not hold up the other device', async () => {
    const built = await scanned();
    const read = built.bus.read.bind(built.bus);
    const held: (() => void)[] = [];
    vi.spyOn(built.bus, 'read').mockImplementation((romId, attribute) =>
      romId === MULTI
        ? new Promise((_resolve, reject) => {
            held.push(() => {
              reject(new Error('given up'));
            });
          })
        : read(romId, attribute),
    );

    await pass(built, 120_000);
    built.bus.set(THERMOMETER, 'temperature', 23.5);
    await pass(built, 180_000);
    const res = await send(built, 'GET', ID);
    for (const giveUp of held) giveUp();

    expect(held.length).toBeGreaterThan(0);
    expect(res).toMatchObject({ ok: true, body: { value: 23.5, polled: { stale: false } } });
  });

  it('[16 §8] reads succeed again: value and `$unreachable` recover', async () => {
    const built = await scanned();
    built.bus.fail(MULTI);
    await pass(built, 180_000);
    expect(await unreachable(built)).toEqual(TAILS);

    built.bus.fail(MULTI, false);
    built.bus.set(MULTI, 'VDD', 5.25);
    await pass(built, 60_000);

    expect(await unreachable(built)).toEqual([]);
    expect(body(await send(built, 'GET', `${MID}.VDD`))).toMatchObject({
      value: 5.25,
      polled: { stale: false },
    });
  });
});

/** A DS2438 whose temperature is read on every tenth tick only, `VDD` on every one. */
async function mixed(): Promise<Built> {
  const fake = new FakeOwserver().device(MULTI, { temperature: 19.25, VDD: 4.75 });
  const built = await boot({ bus: fake });
  await adopt(built);
  body(await store(built, { romId: MID, endpoints: { temperature: { scanFactor: 10 } } }));
  return built;
}

describe('mixed `scanFactor`', () => {
  it('[16 §8] a device that answers stays reachable while only a broken attribute is due', async () => {
    const built = await mixed();
    const read = built.bus.read.bind(built.bus);
    vi.spyOn(built.bus, 'read').mockImplementation((romId, attribute) =>
      attribute === 'VDD' ? Promise.reject(new Error('broken')) : read(romId, attribute),
    );
    await pass(built, 10 * 60_000);

    // Up to the third good read of the temperature; most ticks read `VDD` alone.
    for (let tick = 10; tick <= 30; tick += 1) {
      expect(await send(built, 'GET', `${MID}.temperature`), `tick ${String(tick)}`).toMatchObject({
        ok: true,
        body: { value: 19.25, polled: { stale: false } },
      });
      expect(await unreachable(built)).not.toContain(`${MID}.temperature`);
      const broken = await send(built, 'GET', `${MID}.VDD`);
      expect(broken).toMatchObject(broken.ok ? { body: { polled: { stale: true } } } : down);
      await pass(built, 60_000);
    }
  });

  it('[16 §8] a silent device becomes `unreachable` and stays so', async () => {
    const built = await mixed();
    await pass(built, 10 * 60_000);
    built.bus.fail(MULTI);

    // Both endpoints have failed twice by tick 30.
    await pass(built, 20 * 60_000);

    for (let tick = 30; tick <= 40; tick += 1) {
      expect(await unreachable(built), `tick ${String(tick)}`).toEqual(TAILS);
      for (const at of TAILS) expect(await send(built, 'GET', at)).toMatchObject(down);
      await pass(built, 60_000);
    }
  });
});

describe('`owserver` down', () => {
  it('[16 §8] adopted devices are `unreachable`, and recover once it is back', async () => {
    const built = await scanned();
    built.bus.down();

    await pass(built, 180_000);

    expect(await unreachable(built)).toEqual([...TAILS, ID]);
    expect(await send(built, 'GET', ID)).toMatchObject(down);

    built.bus.down(false);
    await pass(built, 60_000);

    expect(await unreachable(built)).toEqual([]);
    expect(body(await send(built, 'GET', ID))).toMatchObject({ value: 21.5 });
  });
});
