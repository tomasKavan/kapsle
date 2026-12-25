import {
  address,
  createKit,
  deadlineFrom,
  driverId,
  millis,
  remote,
  remoteDevice,
  tail,
} from '@kapsle/module-sdk';
import { fakeContext, type FakeContext } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { createDriverKit } from './create-driver-kit.js';
import { FixtureDriver } from './testing/index.js';

const { device, reading, channel, method, Values } = createKit('device');

// Each codec here changes the value, so a cast instead of a decode or encode fails.
const boiler = device('boiler', {
  '@': channel(Values.struct({ at: Values.timestamp() }), { subscribe: true }),
  total: reading(Values.uint64()),
  run: method('mutates', Values.timestamp(), Values.timestamp()),
});

const ONB = driverId('ONB');
const AT = address(ONB, tail('b'));
const TOTAL = address(ONB, tail('b.total'));
const RUN = address(ONB, tail('b.run'));

/** A driver with a `DriverKit`, linked to another driver that holds a `boiler`. */
function boot() {
  const far = new FixtureDriver(fakeContext(), { id: ONB });
  const source = far.bind(tail('b'), boiler, { '@': { at: 60 }, total: '12' });
  far.attach();
  const ctx = fakeContext();
  ctx.messaging.peer(ONB, far.peer);
  return { ctx, source, kit: createDriverKit(ctx) };
}

/** Lets pending deliveries run; no time passes. */
const settle = (ctx: FakeContext) => ctx.clock.advance(millis(0));

describe('kit.remote', () => {
  it('[09 §3.11] get, set and call go over the ctx of the driver, as remote()', async () => {
    const { ctx, source, kit } = boot();
    const state = kit.remote(AT, boiler.fields['@']);
    const run = kit.remote(RUN, boiler.fields.run);

    expect(state.address).toBe(AT);
    expect(await kit.remote(TOTAL, boiler.fields.total).get()).toBe(12n);
    expect(await state.get()).toEqual(await remote(ctx, AT, boiler.fields['@']).get());
    expect(await state.set({ at: new Date(2000) })).toEqual({ at: new Date(2000) });
    source.callResult('run', { ok: true, result: 3 });
    expect(await run.call(new Date(1000))).toEqual({ ok: true, result: new Date(3000) });

    expect(source.sets).toEqual([{ field: '@', value: { at: 2 } }]);
    expect(source.calls).toEqual([{ field: 'run', payload: 1 }]);
    // Two of them are the get and the remote() get it is compared to.
    expect(ctx.messaging.calls).toHaveLength(5);
  });

  it('[09 §3.11] subscribe is over the ctx of the driver', async () => {
    const { ctx, source, kit } = boot();
    const seen: { at: Date }[] = [];

    const stop = kit.remote(AT, boiler.fields['@']).subscribe((value) => seen.push(value));
    await settle(ctx);
    source.set('@', { at: 90 });
    await settle(ctx);

    expect(seen.at(-1)).toEqual({ at: new Date(90_000) });
    expect(ctx.messaging.listSubscriptions()).toHaveLength(1);
    stop();
    expect(ctx.messaging.listSubscriptions()).toEqual([]);
  });
});

describe('kit.remoteDevice', () => {
  it('[09 §3.11] get, getFields, getAll and fields, as remoteDevice()', async () => {
    const { ctx, source, kit } = boot();
    const far = kit.remoteDevice(AT, boiler);

    expect(far.address).toBe(AT);
    expect(far.fields.total.address).toBe(TOTAL);
    expect(await far.get()).toEqual({ at: new Date(60_000) });
    expect(await far.getFields(['total'])).toStrictEqual({ total: 12n });
    expect(await far.getAll()).toStrictEqual(await remoteDevice(ctx, AT, boiler).getAll());
    expect(await far.fields['@'].set({ at: new Date(2000) })).toEqual({ at: new Date(2000) });
    source.callResult('run', { ok: true, result: 3 });
    expect(await far.fields.run.call(new Date(1000))).toEqual({
      ok: true,
      result: new Date(3000),
    });
    expect(ctx.messaging.calls).toHaveLength(6);
  });

  it('[09 §3.11] the deadline of the caller reaches the request', async () => {
    const { ctx, kit } = boot();
    const deadline = deadlineFrom(ctx.clock, millis(1234));

    await kit.remoteDevice(AT, boiler).get(deadline);

    expect(ctx.messaging.calls).toMatchObject([{ deadline }]);
  });

  it('[09 §3.11] subscribe is over the ctx of the driver', async () => {
    const { ctx, source, kit } = boot();
    const seen: { at: Date }[] = [];

    kit.remoteDevice(AT, boiler).fields['@'].subscribe((value) => seen.push(value));
    await settle(ctx);
    source.set('@', { at: 90 });
    await settle(ctx);

    expect(seen.at(-1)).toEqual({ at: new Date(90_000) });
    expect(ctx.messaging.listSubscriptions()).toHaveLength(1);
  });
});
