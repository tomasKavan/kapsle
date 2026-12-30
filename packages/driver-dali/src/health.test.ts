import { millis, reservedTails, Values } from '@kapsle/module-sdk';
import { describe, expect, it } from 'vitest';

import type { DaliBusHealth } from './dali-bus-health.js';
import { RigFactory, startedRig } from './testing/dali-driver-fixtures.js';
import { FakeDaliController } from './testing/fake-dali-controller.js';

const HEALTH = reservedTails.health;
const START = new Date('2026-01-02T03:04:05.000Z');

const bus = (state: DaliBusHealth['state']): DaliBusHealth => ({ state, lastGoodAt: null });
const later = (ms: number) => Values.timestamp().codec.encode(new Date(START.getTime() + ms));

/** A started driver whose buses are in `states` from the beginning. */
async function rigOf(...states: DaliBusHealth['state'][]) {
  const buses = states.map((state) => {
    const controller = new FakeDaliController();
    controller.health(bus(state));
    return controller;
  });
  const factory = new RigFactory(Object.fromEntries(buses.entries()));
  const rig = await startedRig({ factory, start: START });
  const at = (i: number): FakeDaliController => {
    const controller = buses[i];
    if (controller === undefined) throw new Error(`no bus ${String(i)}`);
    return controller;
  };
  return { ...rig, bus: at };
}

describe('`$health` of the `dali` driver', () => {
  it.each([
    { state: 'online', health: 'ok' },
    { state: 'unknown', health: 'degraded' },
    { state: 'probing', health: 'degraded' },
    { state: 'degraded', health: 'degraded' },
    { state: 'offline', health: 'offline' },
  ] as const)('[18 §7.2] a bus `$state` is `$health`', async ({ state, health }) => {
    const fromStart = await rigOf(state);
    const changed = await rigOf(state === 'online' ? 'offline' : 'online');
    changed.bus(0).health(bus(state));

    for (const rig of [fromStart, changed]) {
      expect(await rig.get(HEALTH)).toMatchObject({ ok: true, body: { state: health } });
    }
  });

  it.each([
    { states: ['degraded', 'online'], health: 'degraded' },
    { states: ['online', 'online'], health: 'ok' },
  ] as const)('[18 §12] buses $states are `$health`', async ({ states, health }) => {
    const rig = await rigOf(...states);

    expect(await rig.get(HEALTH)).toMatchObject({ ok: true, body: { state: health } });
  });

  it.each([
    { states: ['offline', 'degraded'], health: 'offline' },
    { states: ['online', 'offline'], health: 'offline' },
    { states: ['online', 'probing'], health: 'degraded' },
  ] as const)('[18 §7.2] the worst bus wins: $states', async ({ states, health }) => {
    const rig = await rigOf(...states);

    expect(await rig.get(HEALTH)).toMatchObject({ ok: true, body: { state: health } });
  });

  it('[18 §12] `bus.<i>.raw.health` is its own bus, never the aggregate', async () => {
    const rig = await rigOf('degraded', 'online');

    expect(await rig.get('bus.0.raw.health')).toMatchObject({ body: { state: 'degraded' } });
    expect(await rig.get('bus.1.raw.health')).toMatchObject({ body: { state: 'online' } });
  });

  it('[18 §7.2] emits `$health` when the aggregate state changes, not otherwise', async () => {
    const rig = await rigOf('online', 'online');
    const before = rig.emitted(HEALTH).length;
    const since = () => rig.emitted(HEALTH).slice(before);

    rig.bus(0).health({ state: 'online', lastGoodAt: START });
    await rig.ctx.clock.advance(millis(0));
    expect(since()).toEqual([]);

    rig.bus(0).health(bus('degraded'));
    await rig.ctx.clock.advance(millis(0));
    expect(since()).toMatchObject([{ state: 'degraded' }]);

    rig.bus(1).health(bus('probing'));
    await rig.ctx.clock.advance(millis(0));
    expect(since()).toHaveLength(1);

    rig.bus(1).health(bus('offline'));
    await rig.ctx.clock.advance(millis(0));
    expect(since()).toMatchObject([{ state: 'degraded' }, { state: 'offline' }]);
  });

  it('[18 §7.2] `since` is the calendar time of the last change of `state`', async () => {
    const rig = await rigOf('online', 'online');

    await rig.ctx.clock.advance(millis(1000));
    rig.bus(0).health(bus('degraded'));
    expect(await rig.get(HEALTH)).toMatchObject({ body: { since: later(1000) } });

    await rig.ctx.clock.advance(millis(1000));
    rig.bus(1).health(bus('probing'));
    expect(await rig.get(HEALTH)).toMatchObject({ body: { since: later(1000) } });

    await rig.ctx.clock.advance(millis(1000));
    rig.bus(1).health(bus('offline'));
    expect(await rig.get(HEALTH)).toMatchObject({ body: { since: later(3000) } });
    expect(rig.emitted(HEALTH).at(-1)).toMatchObject({ state: 'offline', since: later(3000) });
  });
});

describe('the `dali` driver on a frozen context', () => {
  it('[18 §7.2] GET `$health` answers the aggregate of two buses', async () => {
    const rig = await rigOf('degraded', 'online');
    expect(Object.isFrozen(rig.ctx)).toBe(true);

    expect(await rig.get(HEALTH)).toMatchObject({ ok: true, body: { state: 'degraded' } });
  });

  it('[18 §7.2] a change of the aggregate still emits `$health`', async () => {
    const rig = await rigOf('online', 'online');
    expect(Object.isFrozen(rig.ctx)).toBe(true);
    const before = rig.emitted(HEALTH).length;

    rig.bus(1).health(bus('offline'));
    await rig.ctx.clock.advance(millis(0));

    expect(rig.emitted(HEALTH).slice(before)).toMatchObject([{ state: 'offline' }]);
  });

  it('[18 §7.2] other GET and CALL requests still reach their handlers', async () => {
    const rig = await rigOf('degraded', 'online');
    expect(Object.isFrozen(rig.ctx)).toBe(true);
    const frame = { addressByte: 0x0b, dataByte: 0x20, sendTwice: true };
    rig.bus(1).reply(frame, {
      ok: true,
      result: { forward: frame, origin: 'self', observedAt: START },
    });

    expect(await rig.get('bus.1.raw.health')).toMatchObject({
      ok: true,
      body: { state: 'online' },
    });
    expect(await rig.call('bus.1.raw.send', frame)).toMatchObject({ ok: true });
    expect(rig.bus(1).sent.map((sent) => sent.frame)).toEqual([frame]);
    expect(rig.bus(0).sent).toEqual([]);
  });
});
