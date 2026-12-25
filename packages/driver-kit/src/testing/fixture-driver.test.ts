import type { Value } from '@kapsle/client';
import {
  address,
  createKit,
  driverId,
  groupId,
  millis,
  remoteDevice,
  tail,
  type CallOutcome,
  type Response,
} from '@kapsle/module-sdk';
import { fakeContext, type FakeContext } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { sensorTemp } from '../sensor-types.js';
import { fatalsOf } from './bind-fixtures.js';
import { FixtureDriver, fixtureTypes } from './index.js';

const { device, reading, channel, method, Values } = createKit('device');

/** A subscribeable channel of a struct, a timestamp channel and a method. */
const valve = device('valve', {
  '@': channel(Values.struct({ open: Values.bool() }), { subscribe: true }),
  since: channel(Values.timestamp()),
  run: method('mutates', Values.text(), Values.timestamp()),
});

const ONB = driverId('ONB');
const at = (t: string) => address(ONB, tail(t));

/** A `FixtureDriver` and a consumer linked to it. */
function boot(): { ctx: FakeContext; driver: FixtureDriver; other: FakeContext } {
  const ctx = fakeContext();
  const driver = new FixtureDriver(ctx, { id: ONB });
  const other = fakeContext();
  other.messaging.peer(ONB, driver.peer);
  return { ctx, driver, other };
}

/** `boot()` with a `valve` bound at `v` and the driver attached. */
function bootValve() {
  const booted = boot();
  const source = booted.driver.bind(tail('v'), valve, { '@': { open: false }, since: 5 });
  booted.driver.attach();
  return { ...booted, source };
}

const answer = (res: Response): { body: Value } | { error: string } =>
  res.ok ? { body: res.body } : { error: res.error.kind };

/** Lets pending deliveries run; no time passes. */
const settle = (ctx: FakeContext) => ctx.clock.advance(millis(0));

const temperature = { value: 21.5, polled: { readAt: 7, stale: false } };

describe('FixtureDriver', () => {
  it('[09 §8.1] the §8.1 example: a remote SET lands in sets, nothing is fatal', async () => {
    const ctx = fakeContext();
    const onb = new FixtureDriver(ctx, { id: ONB });
    const source = onb.bind(tail('2.ro.04'), fixtureTypes.ro, { '@': false });
    onb.attach();

    const other = fakeContext();
    other.messaging.peer(ONB, onb.peer);
    const relay = remoteDevice(other, at('2.ro.04'), fixtureTypes.ro);
    await relay.fields['@'].set(true);

    expect(source.sets).toEqual([{ field: '@', value: true }]);
    expect(ctx.fatal).toEqual([]);
  });

  it('[09 §8.1] bind() is a real bindDevice: opts reach kit.list(), a duplicate tail is fatal', () => {
    const { ctx, driver } = boot();
    const group = groupId('g');
    driver.kit.defineGroup(group, { label: { en: 'G' } });
    driver.bind(tail('v'), valve, {}, { label: 'RO2.1', group });

    expect(driver.kit.list()).toMatchObject([{ tail: 'v', kind: 'valve', label: 'RO2.1', group }]);
    expect(ctx.fatal).toEqual([]);
    expect(fatalsOf(ctx, () => driver.bind(tail('v'), valve))).not.toEqual([]);
  });

  it('[09 §8.1] requests are not-ready before attach() and answered through peer after it', async () => {
    const { driver, other } = boot();
    driver.bind(tail('v'), valve, { since: 5 });

    expect(answer(await other.messaging.get(at('v.since')))).toEqual({ error: 'not-ready' });
    driver.attach();
    expect(answer(await other.messaging.get(at('v.since')))).toEqual({ body: 5 });
  });

  it('[09 §8.1] bind() takes a real DeviceType of another package', async () => {
    const { ctx, driver, other } = boot();
    const temp = await sensorTemp(createKit('device'));
    driver.bind(tail('t'), temp, { '@': temperature });
    driver.attach();

    expect(driver.kit.list()).toMatchObject([{ tail: 't', kind: 'sensor.temp' }]);
    expect(answer(await other.messaging.get(at('t')))).toEqual({ body: temperature });
    expect(ctx.fatal).toEqual([]);
  });

  it('[09 §8.1] an optional() field not named in initial is unbound', async () => {
    const { driver, other } = boot();
    const temp = await sensorTemp(createKit('device'));
    driver.bind(tail('t'), temp, { '@': temperature, intervalS: 10 });
    driver.attach();

    expect(Object.keys(driver.kit.list()[0]?.fields ?? {}).sort()).toEqual(['@', 'intervalS']);
    expect(answer(await other.messaging.get(at('t.valid')))).toEqual({ error: 'unknown-address' });
    expect(answer(await other.messaging.get(at('t.intervalS')))).toEqual({ body: 10 });
  });

  it('[09 §8.1] GET answers the initial value; value() follows a consumer SET', async () => {
    const { other, source } = bootValve();

    expect(source.value('since')).toBe(5);
    expect(answer(await other.messaging.get(at('v.since')))).toEqual({ body: 5 });
    await other.messaging.set(at('v.since'), 9);
    expect(source.value('since')).toBe(9);
    expect(answer(await other.messaging.get(at('v.since')))).toEqual({ body: 9 });
  });

  it('[09 §8.1] set() is stored and emitted to subscribers, and is not listed in sets', async () => {
    const { other, source } = bootValve();
    const seen: Value[] = [];
    other.messaging.subscribe(at('v'), (event) => {
      if (event.address === at('v')) seen.push(event.value);
    });
    await settle(other);

    source.set('@', { open: true });
    await settle(other);

    expect(seen.at(-1)).toEqual({ open: true });
    expect(source.value('@')).toEqual({ open: true });
    expect(answer(await other.messaging.get(at('v')))).toEqual({ body: { open: true } });
    expect(source.sets).toEqual([]);
  });

  it('[09 §8.1] sets lists every consumer SET, in order', async () => {
    const { other, source } = bootValve();

    await other.messaging.set(at('v'), { open: true });
    await other.messaging.set(at('v.since'), 8);
    await other.messaging.set(at('v'), { open: false });

    expect(source.sets).toEqual([
      { field: '@', value: { open: true } },
      { field: 'since', value: 8 },
      { field: '@', value: { open: false } },
    ]);
  });

  it('[09 §8.1] calls lists every CALL with its payload', async () => {
    const { other, source } = bootValve();
    const done = { ok: true as const, result: { en: 'done' } };

    source.callResult('run', done);
    await other.messaging.call(at('v.run'), 3);
    source.callResult('run', done);
    await other.messaging.call(at('v.run'), 4);

    expect(source.calls).toEqual([
      { field: 'run', payload: 3 },
      { field: 'run', payload: 4 },
    ]);
  });

  it('[09 §8.1] callResult() decides what the next CALL answers', async () => {
    const { driver, other } = boot();
    const source = driver.bind(tail('c'), fixtureTypes.cmd);
    driver.attach();
    const call = async (outcome: CallOutcome<Value, string>): Promise<Response> => {
      source.callResult('@', outcome);
      return other.messaging.call(at('c'), 'go');
    };

    expect(await call({ ok: true, result: 'done' })).toMatchObject({ ok: true, body: 'done' });
    expect(
      await call({ ok: false, kind: 'domain-error', domainErrorKind: 'refused', detail: 'no' }),
    ).toMatchObject({
      ok: false,
      error: { kind: 'domain-error', domainErrorKind: 'refused', detail: 'no' },
    });
    expect(await call({ ok: false, kind: 'unreachable', detail: 'gone' })).toMatchObject({
      ok: false,
      error: { kind: 'unreachable', detail: 'gone' },
    });
    expect(await call({ ok: false, kind: 'timeout', detail: 'slow' })).toMatchObject({
      ok: false,
      error: { kind: 'timeout', detail: 'slow' },
    });
  });

  it('[09 §8.1] unreachable() lists the device; GET, SET and CALL answer unreachable', async () => {
    const { driver, other, source } = bootValve();
    const input = driver.bind(tail('d'), fixtureTypes.di, { '@': true });
    const unreachable = { error: 'unreachable' };
    const list = async () => answer(await other.messaging.get(at('$unreachable')));

    source.unreachable();
    expect(await list()).toEqual({ body: ['v'] });
    expect(answer(await other.messaging.get(at('v')))).toEqual(unreachable);
    expect(answer(await other.messaging.set(at('v.since'), 9))).toEqual(unreachable);
    expect(answer(await other.messaging.call(at('v.run'), 1))).toEqual(unreachable);

    source.unreachable(false);
    expect(await list()).toEqual({ body: [] });
    expect(answer(await other.messaging.get(at('v')))).toEqual({ body: { open: false } });
    expect(answer(await other.messaging.set(at('v.since'), 9))).toEqual({ body: 9 });
    source.callResult('run', { ok: true, result: { en: 'done' } });
    expect(answer(await other.messaging.call(at('v.run'), 1))).toEqual({ body: { en: 'done' } });

    // A reading of a fixture device does not answer either.
    input.unreachable();
    expect(await list()).toEqual({ body: ['d'] });
    expect(answer(await other.messaging.get(at('d')))).toEqual(unreachable);
  });

  it('[09 §8.1] unbind() makes the address unknown', async () => {
    const { driver, other } = bootValve();

    driver.unbind(tail('v'));

    expect(answer(await other.messaging.get(at('v')))).toEqual({ error: 'unknown-address' });
    expect(answer(await other.messaging.get(at('v.since')))).toEqual({ error: 'unknown-address' });
    expect(driver.kit.list()).toEqual([]);
  });

  it('[09 §8.1] fixtureTypes have the stated shapes and value types', () => {
    const { di, ro, temp, cmd, text } = fixtureTypes;
    const bool = { type: 'primitive', format: 'bool' };

    expect(di.fields['@']).toMatchObject({ shape: 'reading', schema: bool });
    expect(ro.fields['@']).toMatchObject({ shape: 'channel', schema: bool });
    expect(temp.fields['@'].shape).toBe('reading');
    expect(temp.fields['@'].schema.type).toBe('primitive');
    expect(JSON.stringify(temp.fields['@'].schema)).toMatch(/"format":"(u?int|float)/);
    expect(cmd.fields['@'].shape).toBe('method');
    expect(text.fields['@'].shape).toBe('reading');
    expect(text.fields['@'].schema).toEqual(reading(Values.text()).schema);
    expect(new Set([di, ro, temp, cmd, text].map((type) => type.kind)).size).toBe(5);
  });
});
