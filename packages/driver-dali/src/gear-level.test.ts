import { describe, expect, it } from 'vitest';

import { DaliFrames } from './frames.js';
import {
  expectError,
  gearRig,
  getBody,
  short,
  type GearBus,
  type Outcome,
} from './testing/gear-fixtures.js';

const GEAR = 'bus.0.gear.5';
const G5 = short(5);

const SETTINGS = [
  ['fadeTime', 7, (t) => DaliFrames.storeDtrAsFadeTime(t)],
  ['fadeRate', 9, (t) => DaliFrames.storeDtrAsFadeRate(t)],
  ['minLevel', 85, (t) => DaliFrames.storeDtrAsMinLevel(t)],
  ['maxLevel', 230, (t) => DaliFrames.storeDtrAsMaxLevel(t)],
  ['powerOnLevel', 255, (t) => DaliFrames.storeDtrAsPowerOnLevel(t)],
  ['systemFailureLevel', 0, (t) => DaliFrames.storeDtrAsSystemFailureLevel(t)],
] as const satisfies readonly (readonly [string, number, typeof DaliFrames.reset])[];

/** The `more` flag of each frame the bus has got. */
const more = (bus: GearBus) => bus.controller.sent.map((s) => s.more === true);

describe('SET of the level of a gear', () => {
  it('[18 §12] an instant nonzero SET is `enableDapcSequence` → `dapc` in one entry', async () => {
    const { rig, bus } = await gearRig();
    bus.clear();
    const release = bus.controller.hold(DaliFrames.enableDapcSequence(G5));

    const instant = rig.set(GEAR, { intensity: 100, instant: true });
    await rig.settle();
    // A SET that waits goes after both frames, not between them.
    const later = rig.set(GEAR, { intensity: 50 });
    await rig.settle();
    release();
    await Promise.all([instant, later]);

    expect(bus.frames()).toEqual([
      DaliFrames.enableDapcSequence(G5),
      DaliFrames.dapc(G5, 100),
      DaliFrames.dapc(G5, 50),
    ]);
    expect(more(bus).slice(-3)).toEqual([true, false, false]);
  });

  it('[18 §12] an instant SET leaves the cached `fadeTime` as it is', async () => {
    const { rig, bus } = await gearRig();
    await rig.set(`${GEAR}.fadeTime`, 4);
    bus.clear();

    await rig.set(GEAR, { intensity: 100, instant: true });

    expect(bus.frames()).toEqual([DaliFrames.enableDapcSequence(G5), DaliFrames.dapc(G5, 100)]);
    expect(await getBody(rig, `${GEAR}.fadeTime`)).toBe(4);
    expect(rig.emitted(`${GEAR}.fadeTime`)).toEqual([4]);
  });

  it.each([1, 100, 254])('[18 §9.2] SET %i is `dapc` of that level', async (intensity) => {
    const { rig, bus } = await gearRig();
    bus.clear();

    const response = await rig.set(GEAR, { intensity });

    expect(response).toMatchObject({ ok: true, body: { intensity } });
    expect(bus.frames()).toEqual([DaliFrames.dapc(G5, intensity)]);
  });

  it.each([
    { name: 'SET 0 is DAPC 0', instant: false, frame: DaliFrames.off(G5, { fade: true }) },
    { name: 'an instant SET 0 is OFF', instant: true, frame: DaliFrames.off(G5) },
  ])('[18 §9.2] $name', async ({ instant, frame }) => {
    const { rig, bus } = await gearRig();
    bus.clear();

    await rig.set(GEAR, { intensity: 0, instant });

    expect(bus.frames()).toEqual([frame]);
    expect(await getBody(rig, GEAR)).toEqual({ intensity: 0 });
  });
});

describe('SET of a setting of a gear', () => {
  it.each(SETTINGS)(
    '[18 §9.1] SET of `%s` is `setDtr` and its store in one entry',
    async (field, value, store) => {
      const { rig, bus } = await gearRig();
      bus.clear();
      const before = bus.controller.sent.length;
      const release = bus.controller.hold(DaliFrames.setDtr(value));

      const setting = rig.set(`${GEAR}.${field}`, value);
      await rig.settle();
      const other = rig.set(GEAR, { intensity: 50 });
      await rig.settle();
      release();
      expect(await setting).toMatchObject({ ok: true, body: value });
      await other;

      expect(bus.frames()).toEqual([DaliFrames.setDtr(value), store(G5), DaliFrames.dapc(G5, 50)]);
      expect(more(bus).slice(before)).toEqual([true, false, false]);
      expect(await getBody(rig, `${GEAR}.${field}`)).toBe(value);
      expect(rig.emitted(`${GEAR}.${field}`)).toEqual([value]);
    },
  );
});

describe('a SET that is refused or fails', () => {
  it.each([
    { name: 'intensity 255', tail: GEAR, payload: { intensity: 255 } },
    { name: 'intensity -1', tail: GEAR, payload: { intensity: -1 } },
    { name: 'fadeTime 16', tail: `${GEAR}.fadeTime`, payload: 16 },
    { name: 'fadeRate 16', tail: `${GEAR}.fadeRate`, payload: 16 },
  ])('[18 §9.1] $name is `bad-payload`, no frame', async ({ tail, payload }) => {
    const { rig, bus } = await gearRig();
    bus.clear();

    expectError(await rig.set(tail, payload), 'bad-payload');

    expect(bus.frames()).toEqual([]);
  });

  const failures: readonly { name: string; outcome: Outcome; error: object }[] = [
    {
      name: '`unreachable`',
      outcome: { ok: false, kind: 'unreachable', detail: 'no line' },
      error: { kind: 'unreachable' },
    },
    {
      name: '`timeout`',
      outcome: { ok: false, kind: 'timeout', detail: 'no confirmation' },
      error: { kind: 'timeout' },
    },
    ...(['bus-collision-unresolved', 'buffer-full', 'controller-error'] as const).map((kind) => ({
      name: `\`${kind}\``,
      outcome: { ok: false, kind: 'domain-error', domainErrorKind: kind, detail: kind } as const,
      error: { kind: 'domain-error', domainErrorKind: kind },
    })),
  ];

  it.each(failures)(
    '[18 §3.1] $name reaches the caller and leaves the cached level',
    async ({ outcome, error }) => {
      const { rig, bus } = await gearRig();
      await rig.set(GEAR, { intensity: 100 });
      bus.answer(DaliFrames.dapc(G5, 50), outcome);

      const response = await rig.set(GEAR, { intensity: 50 });

      expect(response).toMatchObject({ ok: false, error });
      expect(await getBody(rig, GEAR)).toEqual({ intensity: 100 });
      expect(rig.emitted(GEAR)).toEqual([{ intensity: 100 }]);
    },
  );

  it.each(failures)(
    '[18 §3.1] $name on `setDtr` sends no store and leaves the cached setting',
    async ({ outcome, error }) => {
      const { rig, bus } = await gearRig();
      await rig.set(`${GEAR}.fadeTime`, 3);
      bus.answer(DaliFrames.setDtr(7), outcome);
      bus.clear();

      const response = await rig.set(`${GEAR}.fadeTime`, 7);

      expect(response).toMatchObject({ ok: false, error });
      expect(bus.frames()).toEqual([DaliFrames.setDtr(7)]);
      expect(await getBody(rig, `${GEAR}.fadeTime`)).toBe(3);
    },
  );
});
