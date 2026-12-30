import { describe, expect, it } from 'vitest';

import type { DaliFrame } from './frame-model.js';
import { DaliFrames } from './frames.js';
import {
  answered,
  bodyOf,
  expectError,
  getBody,
  levelQuery,
  pass,
  sent,
  short,
  type GearRig,
} from './testing/gear-fixtures.js';
import { FAILED, G2, gearTail, GROUP, groupRig, same, set } from './testing/group-fixtures.js';

const UP = DaliFrames.up(G2);
const DOWN = DaliFrames.down(G2);
const QUERY5 = levelQuery(5);
const QUERY7 = levelQuery(7);
const GEAR5 = gearTail(5);
const GEAR7 = gearTail(7);
const UNKNOWN = 'unreachable';

const DIRECTIONS = [
  { method: 'up', frame: UP, at: 220, before: 200 },
  { method: 'down', frame: DOWN, at: 50, before: 60 },
] as const;

/** Gear 5 goes from 50 to 200, gear 7 from 60 to 220; the group is at `level`. */
async function rampRig(level = 100): Promise<GearRig> {
  const setup = await groupRig();
  await set(setup, `${GEAR5}.minLevel`, 50);
  await set(setup, `${GEAR5}.maxLevel`, 200);
  await set(setup, `${GEAR7}.minLevel`, 60);
  await set(setup, `${GEAR7}.maxLevel`, 220);
  await set(setup, GROUP, { intensity: level });
  setup.bus.clear();
  return setup;
}

async function call(
  { rig }: GearRig,
  method: 'up' | 'down' | 'stop',
  name: string = GROUP,
): Promise<void> {
  bodyOf(await rig.call(`${name}.${method}`));
  await rig.settle();
}

/** `up()`, half a second, `stop()`. */
async function upAndStop(setup: GearRig): Promise<void> {
  await call(setup, 'up');
  await pass(setup.rig, 500);
  await call(setup, 'stop');
}

const dimming = ({ rig }: GearRig, name: string = GROUP) => getBody(rig, `${name}.dimming`);

const queries = ({ bus }: GearRig) => [bus.count(QUERY5), bus.count(QUERY7)];

const isLevelQuery = (frame: DaliFrame): boolean => same(frame, QUERY5) || same(frame, QUERY7);

describe('up() and down() of a group', () => {
  it.each(DIRECTIONS)(
    '[18 §9.4] `$method` repeats the group command every 200 ms until `stop()`',
    async ({ method, frame }) => {
      const setup = await rampRig();
      expect(await dimming(setup)).toBe('none');

      await call(setup, method);
      await pass(setup.rig, 1_000);
      expect(await dimming(setup)).toBe(method);
      await call(setup, 'stop');

      const times = setup.bus.times(frame);
      expect(times.length).toBeGreaterThanOrEqual(5);
      expect(times.slice(1).map((t, i) => t - (times[i] ?? 0))).toEqual(
        times.slice(1).map(() => 200),
      );
      await pass(setup.rig, 1_000);
      expect(setup.bus.count(frame)).toBe(times.length);
      expect(setup.rig.emitted(`${GROUP}.dimming`)).toEqual([method, 'none']);
    },
  );

  it('[18 §9.3] the loop ends after 10 s', async () => {
    const setup = await rampRig();
    const start = setup.rig.ctx.clock.now();

    await call(setup, 'up');
    await pass(setup.rig, 15_000);

    const last = setup.bus.times(UP).at(-1) ?? 0;
    expect(last).toBeGreaterThanOrEqual(start + 9_800);
    expect(last).toBeLessThanOrEqual(start + 10_000);
    expect(await dimming(setup)).toBe('none');
    expect(queries(setup)).toEqual([1, 1]);
  });

  it.each(DIRECTIONS)(
    '[18 §9.4] at the limit of the group, $method sends no first frame',
    async ({ method, frame, at }) => {
      const setup = await rampRig(at);

      await call(setup, method);
      await pass(setup.rig, 1_000);

      expect(setup.bus.count(frame)).toBe(0);
      expect(await dimming(setup)).toBe('none');
    },
  );

  it.each(DIRECTIONS)(
    '[18 §9.4] $method runs while one member is at its own limit and the group is not',
    async ({ method, frame, before }) => {
      const setup = await rampRig(before);

      await call(setup, method);

      expect(setup.bus.count(frame)).toBe(1);
    },
  );

  it('[18 §9.3] an unknown limit does not end the loop', async () => {
    const setup = await groupRig();
    await set(setup, `${GEAR5}.maxLevel`, 200);
    await set(setup, GROUP, { intensity: 254 });

    await call(setup, 'up');
    await pass(setup.rig, 1_000);

    expect(setup.bus.count(UP)).toBeGreaterThanOrEqual(5);
    expect(await dimming(setup)).toBe('up');
  });

  it('[18 §9.3] an unknown level does not end the loop', async () => {
    const setup = await groupRig();
    await set(setup, `${GEAR5}.maxLevel`, 200);
    await set(setup, `${GEAR7}.maxLevel`, 220);

    await call(setup, 'up');
    await pass(setup.rig, 1_000);

    expect(setup.bus.count(UP)).toBeGreaterThanOrEqual(5);
    expect(await dimming(setup)).toBe('up');
  });

  it('[18 §10] a tapped group level at the limit ends the loop', async () => {
    const setup = await rampRig();
    await call(setup, 'up');
    await pass(setup.rig, 500);

    setup.bus.tap(DaliFrames.dapc(G2, 220));
    await setup.rig.settle();
    const frames = setup.bus.count(UP);
    await pass(setup.rig, 2_000);

    expect(setup.bus.count(UP)).toBe(frames);
    expect(await dimming(setup)).toBe('none');
  });
});

describe('the level after `up`/`down`', () => {
  it('[18 §12] unknown from the first frame, with no event, and the loop goes on', async () => {
    const setup = await rampRig();

    await call(setup, 'up');
    expect(setup.bus.count(UP)).toBe(1);
    expectError(await setup.rig.get(GROUP), UNKNOWN);
    await pass(setup.rig, 1_000);

    expect(setup.bus.count(UP)).toBeGreaterThanOrEqual(5);
    expectError(await setup.rig.get(GROUP), UNKNOWN);
    expect(setup.rig.emitted(GROUP)).toEqual([{ intensity: 100 }]);
    expect(setup.bus.frames().filter(isLevelQuery)).toEqual([]);
  });

  it('[18 §12] each member is queried once, 200 ms after the last frame, one at a time', async () => {
    const setup = await rampRig();
    const release = setup.bus.controller.hold(isLevelQuery);
    await upAndStop(setup);
    const last = setup.bus.times(UP).at(-1) ?? 0;

    await pass(setup.rig, last + 199 - setup.rig.ctx.clock.now());
    expect(setup.bus.frames().filter(isLevelQuery)).toEqual([]);
    await pass(setup.rig, 1_000);
    expect(setup.bus.frames().filter(isLevelQuery)).toHaveLength(1);
    release();
    await pass(setup.rig, 1_000);

    expect(queries(setup)).toEqual([1, 1]);
    // Nothing but the loop and the two queries: none to the group address.
    expect(setup.bus.frames().filter((f) => !same(f, UP) && !isLevelQuery(f))).toEqual([]);
  });

  it('[18 §12] equal answers are the level of the group', async () => {
    const setup = await rampRig();
    setup.bus.answer(QUERY5, answered(QUERY5, 180));
    setup.bus.answer(QUERY7, answered(QUERY7, 180));

    await upAndStop(setup);
    await pass(setup.rig, 1_000);

    for (const name of [GROUP, GEAR5, GEAR7]) {
      expect(await getBody(setup.rig, name), name).toEqual({ intensity: 180 });
      expect(setup.rig.emitted(name).at(-1), name).toEqual({ intensity: 180 });
    }
  });

  it.each([
    { name: 'different answers', seven: answered(QUERY7, 176), level7: 176 },
    { name: 'a silent member', seven: sent(QUERY7), level7: 100 },
  ])(
    '[18 §12] $name: the group stays unknown, the next `up()` sends a frame',
    async ({ seven, level7 }) => {
      const setup = await rampRig();
      setup.bus.answer(QUERY5, answered(QUERY5, 180));
      setup.bus.answer(QUERY7, seven);

      await upAndStop(setup);
      await pass(setup.rig, 1_000);

      expectError(await setup.rig.get(GROUP), UNKNOWN);
      expect(setup.rig.emitted(GROUP)).toEqual([{ intensity: 100 }]);
      expect(await getBody(setup.rig, GEAR5)).toEqual({ intensity: 180 });
      expect(await getBody(setup.rig, GEAR7)).toEqual({ intensity: level7 });
      setup.bus.clear();
      await call(setup, 'up');
      expect(setup.bus.count(UP)).toBe(1);
    },
  );
});

describe('when the members are not queried', () => {
  it('[18 §12] a successful group SET ends the loop with no query', async () => {
    const setup = await rampRig();
    await call(setup, 'up');
    await pass(setup.rig, 500);

    await set(setup, GROUP, { intensity: 150 });
    const frames = setup.bus.count(UP);
    await pass(setup.rig, 2_000);

    expect(setup.bus.count(UP)).toBe(frames);
    expect(await dimming(setup)).toBe('none');
    expect(queries(setup)).toEqual([0, 0]);
    expect(await getBody(setup.rig, GROUP)).toEqual({ intensity: 150 });
  });

  it('[18 §12] a member whose `@` was SET after the last frame', async () => {
    const setup = await rampRig();
    await upAndStop(setup);

    await set(setup, GEAR5, { intensity: 150 });
    await pass(setup.rig, 1_000);

    expect(queries(setup)).toEqual([0, 1]);
    expect(await getBody(setup.rig, GEAR5)).toEqual({ intensity: 150 });
  });

  it('[18 §9.3] none when a new group loop started', async () => {
    const setup = await rampRig();
    await upAndStop(setup);

    await call(setup, 'up');
    await pass(setup.rig, 1_000);
    expect(queries(setup)).toEqual([0, 0]);
    await call(setup, 'stop');
    await pass(setup.rig, 1_000);

    expect(queries(setup)).toEqual([1, 1]);
  });

  it('[18 §9.4] not a member in its own newer loop', async () => {
    const setup = await rampRig();
    await upAndStop(setup);

    await call(setup, 'up', GEAR5);
    await pass(setup.rig, 1_000);

    expect(queries(setup)).toEqual([0, 1]);
  });
});

describe('loops of a group and of its members', () => {
  it.each([
    { name: 'no query when it succeeds', fails: false, expected: 0 },
    { name: 'one query when it fails', fails: true, expected: 1 },
  ])('[18 §12] a group SET of `@` ends a member’s loop: $name', async ({ fails, expected }) => {
    const setup = await rampRig();
    if (fails) setup.bus.answer(DaliFrames.dapc(G2, 150), FAILED);
    const gearUp = DaliFrames.up(short(5));
    await call(setup, 'up', GEAR5);
    await pass(setup.rig, 500);

    const response = await setup.rig.set(GROUP, { intensity: 150 });
    await setup.rig.settle();
    const frames = setup.bus.count(gearUp);
    await pass(setup.rig, 2_000);

    expect(response.ok).toBe(!fails);
    expect(setup.bus.count(gearUp)).toBe(frames);
    expect(await dimming(setup, GEAR5)).toBe('none');
    expect(setup.bus.count(QUERY5)).toBe(expected);
  });

  it('[18 §12] a member’s own SET leaves the group’s loop running', async () => {
    const setup = await rampRig();
    await call(setup, 'up');
    await pass(setup.rig, 500);

    await set(setup, GEAR5, { intensity: 150 });
    const frames = setup.bus.count(UP);
    await pass(setup.rig, 1_000);

    expect(setup.bus.count(UP)).toBeGreaterThanOrEqual(frames + 4);
    expect(await dimming(setup)).toBe('up');
  });
});
