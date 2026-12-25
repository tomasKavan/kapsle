import type { Value } from '@kapsle/client';
import {
  address,
  deadlineFrom,
  defaultRequestTimeout,
  driverId,
  groupId,
  messageId,
  reservedTails,
  tail,
  type Event,
  type GroupEntry,
  type Request,
} from '@kapsle/module-sdk';
import { fakeContext, type FakeContext } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import type { DriverKit } from './driver-kit.js';
import { boot, cmd, di, ro, unused } from './testing/bind-fixtures.js';
import { answer, attachWatched, send } from './testing/dispatch-fixtures.js';
import { FixtureDriver } from './testing/fixture-driver.js';
import { fixtureTypes } from './testing/fixture-types.js';
import { changeSince, emitted, full, introspect } from './testing/introspect-fixtures.js';

const writes = { onGet: () => true, onSet: (value: boolean) => value };
const introspectAt = reservedTails.introspect;

const bindRo = (kit: DriverKit, at: string, label?: string) =>
  kit.bindDevice(tail(at), ro, { '@': writes }, label === undefined ? {} : { label });

const bindDi = (kit: DriverKit, at: string) =>
  kit.bindDevice(tail(at), di, {
    '@': { onGet: unused },
    debounce: { onGet: unused, onSet: unused },
  });

const define = (kit: DriverKit, id: string, entry: GroupEntry = { label: { en: id } }) => {
  kit.defineGroup(groupId(id), entry);
};

/** An attached kit, and the generation it is at. */
async function started(prepare: (kit: DriverKit) => void = () => undefined) {
  const booted = boot();
  prepare(booted.kit);
  booted.kit.attach();
  const { generation } = await full(booted.ctx);
  return { ...booted, from: generation };
}

const bindMany = (kit: DriverKit, count: number) => {
  for (let i = 0; i < count; i += 1) bindRo(kit, `t${String(i)}`);
};

describe('generation', () => {
  it('[05 §6] the epoch stays over changes; two kits have different epochs', async () => {
    const { ctx, kit, from } = await started();
    bindRo(kit, 'a');
    kit.unbindDevice(tail('a'));

    expect((await full(ctx)).generation.epoch).toBe(from.epoch);
    expect((await started()).from.epoch).not.toBe(from.epoch);
  });

  it('[09 §8] each bind and unbind raises n by one and emits a change', async () => {
    const { ctx, kit, from } = await started();

    bindRo(kit, 'a');
    bindRo(kit, 'b');
    kit.unbindDevice(tail('a'));

    const at = (steps: number) => ({ epoch: from.epoch, n: from.n + steps });
    const changes = await emitted(ctx);
    expect(changes.map((change) => [change.from, change.to])).toEqual([
      [at(0), at(1)],
      [at(1), at(2)],
      [at(2), at(3)],
    ]);
    expect(changes.map((change) => change.devices)).toEqual([
      { a: { tail: 'a', kind: 'ro' } },
      { b: { tail: 'b', kind: 'ro' } },
      { a: null },
    ]);
    expect(changes[0]).toMatchObject({ driverId: 'self', type: 'driver-kit', form: 'change' });
    expect(Object.keys(changes[0]?.kinds ?? {})).toEqual(['ro']);
    expect(Object.keys(changes[1]?.kinds ?? {})).toEqual([]);
    expect((await full(ctx)).generation).toEqual(at(3));
  });

  it('[09 §3.8] defining or changing a group raises n and travels in the change', async () => {
    const { ctx, kit, from } = await started();
    const first: GroupEntry = { label: { en: 'One' } };
    const second: GroupEntry = { label: { en: 'Two' }, order: 2 };

    define(kit, 'g', first);
    define(kit, 'g', second);

    const changes = await emitted(ctx);
    expect(changes.map((change) => change.to.n)).toEqual([from.n + 1, from.n + 2]);
    expect(changes.map((change) => change.groups)).toEqual([{ g: first }, { g: second }]);
  });

  it('[09 §8] a removed group is null in the change and its devices lose it', async () => {
    const { ctx, kit, from } = await started((k) => {
      define(k, 'g');
      k.bindDevice(tail('a'), ro, { '@': writes }, { group: groupId('g') });
    });

    kit.removeGroup(groupId('g'));

    const changes = await emitted(ctx);
    const change = changes.at(-1);
    expect(change?.to).toEqual({ epoch: from.epoch, n: from.n + 1 });
    expect(change?.from).toEqual(from);
    expect(change?.groups).toEqual({ g: null });
    expect(change?.devices).toStrictEqual({ a: { tail: 'a', kind: 'ro' } });
  });

  it('[09 §3.8] a child of a removed group travels without its parent', async () => {
    const { ctx, kit, from } = await started((k) => {
      define(k, 'p');
      define(k, 'c', { label: { en: 'c' }, parent: groupId('p') });
    });

    kit.removeGroup(groupId('p'));

    const change = await changeSince(ctx, from);
    expect(change.groups).toStrictEqual({ p: null, c: { label: { en: 'c' } } });
  });

  it('[05 §6] a call that changes no table keeps n and emits no change', async () => {
    const { ctx, kit } = await started((k) => {
      bindRo(k, 'a');
    });
    const before = (await full(ctx)).generation;
    const sent = (await emitted(ctx)).length;

    kit.unbindDevice(tail('none'));
    kit.setReachable([tail('a')], false);
    kit.setReachable([tail('a')], true);

    expect((await full(ctx)).generation).toEqual(before);
    expect(await emitted(ctx)).toHaveLength(sent);
  });

  it('[05 §6] a subscriber of $introspect gets a full answer, then each change', async () => {
    const ctx = fakeContext();
    const driver = new FixtureDriver(ctx);
    driver.attach();
    const consumer: FakeContext = fakeContext();
    consumer.messaging.peer(driverId('self'), driver.peer);
    const events: Event[] = [];

    expect(ctx.messaging.expand(introspectAt)).toEqual([introspectAt]);
    consumer.messaging.subscribe(address(driverId('self'), introspectAt), (event) => {
      events.push(event);
    });
    await expect.poll(() => events.length).toBe(1);
    driver.bind(tail('a'), fixtureTypes.ro, { '@': false });
    await expect.poll(() => events.length).toBe(2);

    expect(events[0]?.value).toMatchObject({ form: 'full', devices: [] });
    expect(events[1]?.value).toMatchObject({ form: 'change', devices: { a: { tail: 'a' } } });
  });
});

describe('change log', () => {
  it('[05 §6] GET without since answers full', async () => {
    const { ctx, kit } = await started();
    bindRo(kit, 'a');

    expect((await full(ctx)).devices).toEqual([{ tail: 'a', kind: 'ro' }]);
  });

  it('[09 §8] since inside the log answers one merged change up to now', async () => {
    const { ctx, kit, from } = await started((k) => {
      bindRo(k, 'old');
      bindRo(k, 'kept');
    });

    bindRo(kit, 'a');
    bindRo(kit, 'b');
    kit.unbindDevice(tail('old'));

    const change = await changeSince(ctx, from);
    expect(change.from).toEqual(from);
    expect(change.to).toEqual({ epoch: from.epoch, n: from.n + 3 });
    expect(change).toMatchObject({ driverId: 'self', type: 'driver-kit', form: 'change' });
    expect(change.devices).toEqual({
      a: { tail: 'a', kind: 'ro' },
      b: { tail: 'b', kind: 'ro' },
      old: null,
    });
  });

  it('[09 §8] a bind then an unbind of one tail is null', async () => {
    const { ctx, kit, from } = await started();

    bindRo(kit, 'a');
    kit.unbindDevice(tail('a'));

    expect((await changeSince(ctx, from)).devices).toEqual({ a: null });
  });

  it('[09 §3.10] an unbind then a bind of one tail is the new DeviceRef', async () => {
    const { ctx, kit, from } = await started((k) => {
      bindRo(k, 'a', 'old');
    });

    kit.unbindDevice(tail('a'));
    bindRo(kit, 'a', 'new');

    expect((await changeSince(ctx, from)).devices).toEqual({
      a: { tail: 'a', kind: 'ro', label: 'new' },
    });
  });

  it('[09 §3.10] since = now answers a change with no devices', async () => {
    const { ctx, from } = await started((k) => {
      bindRo(k, 'a');
    });

    const change = await changeSince(ctx, from);

    expect(change.from).toEqual(from);
    expect(change.to).toEqual(from);
    expect(change.devices).toEqual({});
    expect(change.kinds ?? {}).toEqual({});
    expect(change.groups ?? {}).toEqual({});
  });

  it('[05 §6] 16 changes back answers a change; 17 answers full', async () => {
    const { ctx, kit, from } = await started();

    bindMany(kit, 16);
    const change = await changeSince(ctx, from);
    expect(Object.keys(change.devices)).toHaveLength(16);
    expect(change.to.n).toBe(from.n + 16);

    bindRo(kit, 'one.more');
    expect((await full(ctx, from)).devices).toHaveLength(17);
    // the log still covers the last 16
    const later = await changeSince(ctx, { epoch: from.epoch, n: from.n + 1 });
    expect(Object.keys(later.devices)).toHaveLength(16);
  });

  it('[09 §8] since with another epoch answers full', async () => {
    const { ctx, from } = await started();

    await full(ctx, { epoch: `${from.epoch}x`, n: from.n });
  });

  it('[09 §3.10] since ahead of now answers full', async () => {
    const { ctx, from } = await started();

    await full(ctx, { epoch: from.epoch, n: from.n + 1 });
  });

  it('[09 §3.10] group changes count among the 16', async () => {
    const { ctx, kit, from } = await started();

    bindMany(kit, 15);
    define(kit, 'g');
    expect(Object.keys((await changeSince(ctx, from)).groups ?? {})).toEqual(['g']);

    kit.removeGroup(groupId('g'));
    await full(ctx, from);
  });

  it('[09 §8] a change carries a KindEntry only for a kind first bound after from', async () => {
    const { ctx, kit, from } = await started((k) => {
      bindRo(k, 'a');
    });

    bindRo(kit, 'b');
    bindDi(kit, 'd');

    const change = await changeSince(ctx, from);
    expect(Object.keys(change.kinds ?? {})).toEqual(['di']);
    expect(change.kinds?.['di']).toEqual((await full(ctx)).kinds['di']);
  });
});

// The `address` a handler sees is the bare tail (05 §4), which `address()` cannot build.
function isBare(value: string): value is Request['address'] {
  return value.length > 0;
}

function bare(at: string): Request['address'] {
  if (!isBare(at)) throw new RangeError('an empty tail');
  return at;
}

/** A request as the handler gets it, so that no messaging layer checks `since` first. */
function handled(
  ctx: FakeContext,
  method: Request['method'],
  at: string,
  since: Value,
  payload?: Value,
): Request {
  return {
    v: 1,
    id: messageId('since'),
    address: bare(at),
    method,
    options: { since },
    ...(payload === undefined ? {} : { payload }),
    deadline: deadlineFrom(ctx.clock, defaultRequestTimeout),
    origin: { instanceId: driverId('ui'), instanceType: 'api' },
  };
}

describe('a wrong since', () => {
  it('[09 §8] since on another address or method is bad-payload', async () => {
    const { ctx, kit } = boot();
    let written = 0;
    let called = 0;
    kit.bindDevice(tail('a'), ro, {
      '@': {
        onGet: () => true,
        onSet: (value: boolean) => {
          written += 1;
          return value;
        },
      },
    });
    kit.bindDevice(tail('m'), cmd, {
      '@': {
        onCall: () => {
          called += 1;
          return Promise.resolve({ ok: true as const, result: true });
        },
      },
    });
    const { handler } = attachWatched(ctx, kit);
    const since = { ...(await full(ctx)).generation };

    const requests = [
      handled(ctx, 'GET', 'a', since),
      handled(ctx, 'GET', reservedTails.unreachable, since),
      handled(ctx, 'SET', 'a', since, false),
      handled(ctx, 'CALL', 'm', since),
      handled(ctx, 'CALL', introspectAt, since),
      handled(ctx, 'SET', introspectAt, since, false),
    ];
    for (const req of requests) {
      const res = await handler(req);
      expect([req.method, req.address, answer(res)]).toEqual([
        req.method,
        req.address,
        { error: 'bad-payload' },
      ]);
    }
    expect([written, called]).toEqual([0, 0]);
  });

  it('[09 §8] a malformed since is bad-payload', async () => {
    const { ctx, from } = await started();
    const { epoch, n } = from;
    const malformed: readonly Value[] = [
      null,
      'now',
      7,
      [epoch, n],
      {},
      { epoch },
      { n },
      { epoch: 1, n },
      { epoch, n: String(n) },
    ];

    for (const since of malformed) {
      const res = await send(ctx, 'GET', introspectAt, { options: { since } });
      expect([since, answer(res)]).toEqual([since, { error: 'bad-payload' }]);
    }
    // a well-formed one is not refused
    await introspect(ctx, from);
  });
});
