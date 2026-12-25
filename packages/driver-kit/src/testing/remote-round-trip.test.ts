import {
  address,
  createKit,
  driverId,
  millis,
  remote,
  remoteDevice,
  tail,
  type CallOutcome,
} from '@kapsle/module-sdk';
import { fakeContext, type FakeContext } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import { FixtureDriver } from './index.js';

const { device, reading, channel, method, Values } = createKit('device');

const State = Values.struct({ at: Values.timestamp() });

// Each codec here changes the value, so a cast instead of a decode or encode fails.
const boiler = device('boiler', {
  '@': channel(State, { subscribe: true }),
  since: channel(Values.timestamp()),
  total: reading(Values.uint64()),
  run: method('mutates', Values.timestamp(), State, { errorKinds: ['busy'] }),
});

const ONB = driverId('ONB');
const AT = address(ONB, tail('b'));
const SINCE = address(ONB, tail('b.since'));
const RUN = address(ONB, tail('b.run'));

/** A `boiler` behind a `FixtureDriver`, and a consumer linked to it. */
function boot() {
  const driver = new FixtureDriver(fakeContext(), { id: ONB });
  const source = driver.bind(tail('b'), boiler, { '@': { at: 60 }, since: 5, total: '12' });
  driver.attach();
  const other = fakeContext();
  other.messaging.peer(ONB, driver.peer);
  return { source, other };
}

/** Lets pending deliveries run; no time passes. */
const settle = (ctx: FakeContext) => ctx.clock.advance(millis(0));

describe('handles against a FixtureDriver', () => {
  it('[09 §8] remote get, set and call round-trip through the field codecs', async () => {
    const { source, other } = boot();
    const since = remote(other, SINCE, boiler.fields.since);

    expect(await since.get()).toEqual(new Date(5000));
    expect(await since.set(new Date(9000))).toEqual(new Date(9000));
    expect(source.sets).toEqual([{ field: 'since', value: 9 }]);

    source.callResult('run', { ok: true, result: 11 });
    const run = remote(other, RUN, boiler.fields.run);
    expect(await run.call({ at: new Date(7000) })).toEqual({ ok: true, result: new Date(11_000) });
    expect(source.calls).toEqual([{ field: 'run', payload: { at: 7 } }]);
  });

  it('[09 §8] call surfaces domain-error, unreachable and timeout unchanged', async () => {
    const { source, other } = boot();
    const run = remote(other, RUN, boiler.fields.run);
    const failures: CallOutcome<never, 'busy'>[] = [
      { ok: false, kind: 'domain-error', domainErrorKind: 'busy', detail: 'heating', info: 3 },
      { ok: false, kind: 'unreachable', detail: 'gone', info: 'bus' },
      { ok: false, kind: 'timeout', detail: 'slow' },
    ];

    for (const failure of failures) {
      source.callResult('run', failure);
      expect(await run.call({ at: new Date(0) })).toEqual(failure);
    }
  });

  it('[09 §8] remoteDevice get and fields get, set and call round-trip', async () => {
    const { source, other } = boot();
    const far = remoteDevice(other, AT, boiler);

    expect(await far.get()).toEqual({ at: new Date(60_000) });
    expect(await far.fields['@'].get()).toEqual({ at: new Date(60_000) });
    expect(await far.fields.total.get()).toBe(12n);
    expect(await far.fields['@'].set({ at: new Date(2000) })).toEqual({ at: new Date(2000) });
    expect(await far.get()).toEqual({ at: new Date(2000) });
    source.callResult('run', { ok: true, result: 3 });
    expect(await far.fields.run.call({ at: new Date(1000) })).toEqual({
      ok: true,
      result: new Date(3000),
    });
    expect(source.sets).toEqual([{ field: '@', value: { at: 2 } }]);
    expect(source.calls).toEqual([{ field: 'run', payload: { at: 1 } }]);
  });

  it('[09 §8] getFields and getAll send one request each; getAll has no method key', async () => {
    const { other } = boot();
    const far = remoteDevice(other, AT, boiler);

    const some = await far.getFields(['since', 'total']);
    expect(other.messaging.calls).toHaveLength(1);
    expect(some).toStrictEqual({ since: new Date(5000), total: 12n });

    const all = await far.getAll();
    expect(other.messaging.calls).toHaveLength(2);
    expect(all).toStrictEqual({
      '@': { at: new Date(60_000) },
      since: new Date(5000),
      total: 12n,
    });
  });

  it('[09 §8] subscribe receives what set() emits', async () => {
    const { source, other } = boot();
    const seen: { at: Date }[] = [];
    remote(other, AT, boiler.fields['@']).subscribe((value) => seen.push(value));
    await settle(other);

    source.set('@', { at: 90 });
    await settle(other);

    expect(seen.at(-1)).toEqual({ at: new Date(90_000) });
  });
});
