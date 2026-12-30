import { describe, expect, it } from 'vitest';

import { DaliFrames } from './frames.js';
import {
  answered,
  gearRig,
  getBody,
  levelQuery,
  pass,
  sent,
  short,
  type GearRig,
} from './testing/gear-fixtures.js';

const GEAR = 'bus.0.gear.5';
const G5 = short(5);
const UP = DaliFrames.up(G5);
const DOWN = DaliFrames.down(G5);
const QUERY = levelQuery(5);

const DIRECTIONS = [
  { method: 'up', frame: UP, limit: 'maxLevel', at: 200, beyond: 210, before: 190 },
  { method: 'down', frame: DOWN, limit: 'minLevel', at: 50, beyond: 30, before: 60 },
] as const;

/** Level 100, limits 50 and 200; the frames and events of the setup are forgotten. */
async function rampRig(level = 100): Promise<GearRig> {
  const setup = await gearRig();
  await setup.rig.set(`${GEAR}.minLevel`, 50);
  await setup.rig.set(`${GEAR}.maxLevel`, 200);
  await setup.rig.set(GEAR, { intensity: level });
  setup.bus.clear();
  return setup;
}

async function call({ rig }: GearRig, method: 'up' | 'down' | 'stop'): Promise<void> {
  expect(await rig.call(`${GEAR}.${method}`)).toMatchObject({ ok: true });
  await rig.settle();
}

const dimming = ({ rig }: GearRig) => getBody(rig, `${GEAR}.dimming`);

/** The loop sent `frame` every 200 ms, the last one at `end - 200` or later. */
function expectEvery200(times: readonly number[], start: number, end: number): void {
  expect(times[0]).toBeLessThanOrEqual(start + 200);
  expect(times.at(-1)).toBeGreaterThanOrEqual(end - 200);
  expect(times.slice(1).map((t, i) => t - (times[i] ?? 0))).toEqual(times.slice(1).map(() => 200));
}

describe('up() and down()', () => {
  it.each(DIRECTIONS)('[18 §12] `dimming` goes none → $method → none', async ({ method }) => {
    const setup = await rampRig();
    expect(await dimming(setup)).toBe('none');

    await call(setup, method);
    expect(await dimming(setup)).toBe(method);
    await pass(setup.rig, 600);
    await call(setup, 'stop');

    expect(await dimming(setup)).toBe('none');
    expect(setup.rig.emitted(`${GEAR}.dimming`)).toEqual([method, 'none']);
  });

  it.each(DIRECTIONS)(
    '[18 §9.3] `$method` repeats its frame every 200 ms for 10 s',
    async ({ method, frame }) => {
      const setup = await rampRig();
      const start = setup.rig.ctx.clock.now();

      await call(setup, method);
      await pass(setup.rig, 15_000);

      const times = setup.bus.times(frame);
      expectEvery200(times, start, start + 10_000);
      expect(times.at(-1)).toBeLessThanOrEqual(start + 10_000);
      expect(await dimming(setup)).toBe('none');
      expect(setup.bus.count(QUERY)).toBe(1);
    },
  );

  it('[18 §9.3] the frames of the loop are `set` priority', async () => {
    const setup = await gearRig({ queue: { depth: 1, priorities: true } });

    await call(setup, 'up');
    await pass(setup.rig, 500);

    const ups = setup.bus.controller.sent.filter((s) => s.frame.dataByte === UP.dataByte);
    expect(ups.length).toBeGreaterThanOrEqual(2);
    expect(ups.map((s) => s.priority)).toEqual(ups.map(() => 'set'));
  });

  it.each(DIRECTIONS)(
    '[18 §12] a gear at `$limit` sends no first `$method` frame',
    async ({ method, frame, at }) => {
      const setup = await rampRig(at);

      await call(setup, method);
      await pass(setup.rig, 1_000);

      expect(setup.bus.count(frame)).toBe(0);
      expect(await dimming(setup)).toBe('none');
    },
  );

  it.each(DIRECTIONS)(
    '[18 §12] a gear beyond `$limit` sends no first `$method` frame',
    async ({ method, frame, beyond }) => {
      const setup = await rampRig(beyond);

      await call(setup, method);
      await pass(setup.rig, 1_000);

      expect(setup.bus.count(frame)).toBe(0);
    },
  );

  it('[18 §12] a gear that is off sends no `down` frame', async () => {
    const setup = await rampRig(0);

    await call(setup, 'down');
    await pass(setup.rig, 1_000);

    expect(setup.bus.count(DOWN)).toBe(0);
  });

  it.each(DIRECTIONS)(
    '[18 §12] a tapped level at `$limit` ends the loop',
    async ({ method, frame, at }) => {
      const setup = await rampRig();
      await call(setup, method);
      await pass(setup.rig, 500);

      setup.bus.tap(DaliFrames.dapc(G5, at));
      await setup.rig.settle();
      const frames = setup.bus.count(frame);
      await pass(setup.rig, 2_000);

      expect(setup.bus.count(frame)).toBe(frames);
      expect(await dimming(setup)).toBe('none');
      expect(setup.bus.count(QUERY)).toBe(1);
    },
  );

  it.each([
    { name: 'level and limit unknown', level: undefined, limit: undefined },
    { name: 'limit unknown', level: 100, limit: undefined },
    { name: 'level unknown', level: undefined, limit: 200 },
  ])('[18 §12] $name: the loop ends after 10 s', async ({ level, limit }) => {
    const setup = await gearRig();
    const { rig, bus } = setup;
    if (level !== undefined) await rig.set(GEAR, { intensity: level });
    if (limit !== undefined) await rig.set(`${GEAR}.maxLevel`, limit);
    const start = rig.ctx.clock.now();

    await call(setup, 'up');
    await pass(rig, 9_800);
    expect(await dimming(setup)).toBe('up');
    await pass(rig, 5_000);

    expectEvery200(bus.times(UP), start, start + 10_000);
    expect(bus.times(UP).at(-1)).toBeLessThanOrEqual(start + 10_000);
    expect(await dimming(setup)).toBe('none');
  });

  it('[18 §12] the frames of the loop cause no query and no `intensity` event', async () => {
    const setup = await rampRig();

    await call(setup, 'up');
    await pass(setup.rig, 3_000);

    expect(setup.bus.count(UP)).toBeGreaterThanOrEqual(15);
    expect(setup.bus.frames().filter((f) => f.dataByte !== UP.dataByte)).toEqual([]);
    expect(setup.rig.emitted(GEAR)).toEqual([{ intensity: 100 }]);
    expect(await getBody(setup.rig, GEAR)).toEqual({ intensity: 100 });
  });

  it('[18 §9.3] a new loop replaces the running one, one query after the last', async () => {
    const setup = await rampRig();
    await call(setup, 'up');
    await pass(setup.rig, 500);
    const ups = setup.bus.count(UP);

    await call(setup, 'down');
    await pass(setup.rig, 1_000);
    expect(await dimming(setup)).toBe('down');
    await call(setup, 'stop');
    await pass(setup.rig, 1_000);

    expect(setup.bus.count(UP)).toBe(ups);
    expect(setup.bus.count(DOWN)).toBeGreaterThanOrEqual(5);
    expect(setup.bus.count(QUERY)).toBe(1);
    expect(setup.bus.times(QUERY)).toEqual([(setup.bus.times(DOWN).at(-1) ?? 0) + 200]);
  });

  it('[18 §9.3] a loop started before the query of the last one ends with its own', async () => {
    const setup = await rampRig();
    await call(setup, 'up');
    await pass(setup.rig, 500);
    await call(setup, 'stop');

    await call(setup, 'up');
    await pass(setup.rig, 1_000);
    expect(setup.bus.count(QUERY)).toBe(0);
    await call(setup, 'stop');
    await pass(setup.rig, 1_000);

    expect(setup.bus.count(QUERY)).toBe(1);
  });
});

describe('stop()', () => {
  it('[18 §12] one `queryActualLevel`, 200 ms after the last frame', async () => {
    const setup = await rampRig();
    setup.bus.answer(QUERY, answered(QUERY, 187));
    await call(setup, 'up');
    await pass(setup.rig, 500);

    await call(setup, 'stop');
    const frames = setup.bus.count(UP);
    const last = setup.bus.times(UP).at(-1) ?? 0;
    await pass(setup.rig, last + 199 - setup.rig.ctx.clock.now());
    expect(setup.bus.count(QUERY)).toBe(0);
    await pass(setup.rig, 2_000);

    expect(setup.bus.count(UP)).toBe(frames);
    expect(setup.bus.times(QUERY)).toEqual([last + 200]);
    expect(await getBody(setup.rig, GEAR)).toEqual({ intensity: 187 });
    expect(setup.rig.emitted(GEAR)).toEqual([{ intensity: 100 }, { intensity: 187 }]);
  });

  it.each([0, 254])('[18 §9.1] a level query answering %i is that level', async (level) => {
    const setup = await rampRig();
    setup.bus.answer(QUERY, answered(QUERY, level));
    await call(setup, 'up');
    await pass(setup.rig, 500);

    await call(setup, 'stop');
    await pass(setup.rig, 1_000);

    expect(await getBody(setup.rig, GEAR)).toEqual({ intensity: level });
  });

  it.each([
    { name: '255', outcome: answered(QUERY, 255) },
    { name: 'nothing', outcome: sent(QUERY) },
    { name: 'a garbled answer', outcome: sent(QUERY, { garbled: true }) },
  ])('[18 §9.1] a level query answering $name leaves the cache', async ({ outcome }) => {
    const setup = await rampRig();
    setup.bus.answer(QUERY, outcome);
    await call(setup, 'up');
    await pass(setup.rig, 500);

    await call(setup, 'stop');
    await pass(setup.rig, 1_000);

    expect(setup.bus.count(QUERY)).toBe(1);
    expect(await getBody(setup.rig, GEAR)).toEqual({ intensity: 100 });
    expect(setup.rig.emitted(GEAR)).toEqual([{ intensity: 100 }]);
  });

  it('[18 §9.3] `stop()` with no loop sends nothing', async () => {
    const setup = await rampRig();

    await call(setup, 'stop');
    await pass(setup.rig, 1_000);

    expect(setup.bus.frames()).toEqual([]);
    expect(await dimming(setup)).toBe('none');
  });
});

describe('a SET of `@` during a loop', () => {
  it('[18 §12] a successful one ends the loop with no query', async () => {
    const setup = await rampRig();
    await call(setup, 'up');
    await pass(setup.rig, 500);

    await setup.rig.set(GEAR, { intensity: 150 });
    const frames = setup.bus.count(UP);
    await pass(setup.rig, 2_000);

    expect(setup.bus.count(UP)).toBe(frames);
    expect(setup.bus.count(QUERY)).toBe(0);
    expect(await dimming(setup)).toBe('none');
    expect(await getBody(setup.rig, GEAR)).toEqual({ intensity: 150 });
  });

  it('[18 §12] a failed one ends the loop with one query', async () => {
    const setup = await rampRig();
    setup.bus.answer(DaliFrames.dapc(G5, 150), { ok: false, kind: 'timeout', detail: 'lost' });
    await call(setup, 'up');
    await pass(setup.rig, 500);

    expect(await setup.rig.set(GEAR, { intensity: 150 })).toMatchObject({ ok: false });
    const frames = setup.bus.count(UP);
    await pass(setup.rig, 2_000);

    expect(setup.bus.count(UP)).toBe(frames);
    expect(setup.bus.count(QUERY)).toBe(1);
    expect(await dimming(setup)).toBe('none');
  });

  it('[18 §9.3] a successful one after `stop()` leaves no query to send', async () => {
    const setup = await rampRig();
    await call(setup, 'up');
    await pass(setup.rig, 500);
    await call(setup, 'stop');

    await setup.rig.set(GEAR, { intensity: 150 });
    await pass(setup.rig, 2_000);

    expect(setup.bus.count(QUERY)).toBe(0);
  });
});

describe('driver stop()', () => {
  it('[18 §10] ends the loops', async () => {
    const setup = await rampRig();
    await call(setup, 'up');
    await pass(setup.rig, 500);

    await setup.rig.driver.drain();
    await setup.rig.driver.stop();
    setup.bus.clear();
    await pass(setup.rig, 20_000);

    expect(setup.bus.count(UP)).toBe(0);
  });
});
