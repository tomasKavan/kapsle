import { setImmediate } from 'node:timers/promises';

import type { Value } from '@kapsle/client';
import { address, driverId, tail } from '@kapsle/module-sdk';
import type { FakeContext } from '@kapsle/module-sdk/testing';
import { describe, expect, it, vi } from 'vitest';

import { bus } from './testing/bind-fixtures.js';
import { answer, bootDispatch, meter, meterHandlers, send } from './testing/dispatch-fixtures.js';

const unreachable = { error: 'unreachable' };

/** A `meter` at `m` and one at `n`, attached; `spies` watch the handlers of `m`. */
async function booted() {
  const { ctx, kit } = bootDispatch();
  const handlers = meterHandlers();
  const spies = {
    get: vi.spyOn(handlers['@'], 'onGet'),
    set: vi.spyOn(handlers['@'], 'onSet'),
    getLimit: vi.spyOn(handlers.limit, 'onGet'),
    call: vi.spyOn(handlers.reset, 'onCall'),
  };
  const device = kit.bindDevice(tail('m'), meter, handlers);
  kit.bindDevice(tail('n'), meter, meterHandlers());
  kit.attach();
  await setImmediate();
  return { ctx, kit, device, spies };
}

/** A list answer; its order is not specified. */
const sorted = (value: Value): Value => (Array.isArray(value) ? value.map(String).sort() : value);

async function list(ctx: FakeContext): Promise<Value> {
  const res = await send(ctx, 'GET', '$unreachable');
  if (!res.ok) throw new Error(`GET $unreachable: ${res.error.kind}`);
  return sorted(res.body);
}

/** What was emitted on `at` after the first `from` events. */
function emitted(ctx: FakeContext, at: string, from = 0): Value[] {
  const wanted = address(driverId('self'), tail(at));
  return ctx.messaging.events
    .slice(from)
    .filter((event) => event.address === wanted)
    .map((event) => event.value);
}

describe('$unreachable', () => {
  it('[09 §8] GET answers the whole list, [] at first', async () => {
    const { ctx, kit } = await booted();

    expect(await list(ctx)).toEqual([]);
    kit.setReachable([tail('m')], false);
    kit.setReachable([tail('n')], false);
    expect(await list(ctx)).toEqual(['m', 'n']);
  });

  it('[09 §8] each change emits the whole list', async () => {
    const { ctx, kit } = await booted();

    kit.setReachable([tail('m')], false);
    kit.setReachable([tail('n')], false);
    kit.setReachable([tail('m')], true);
    await setImmediate();

    expect(emitted(ctx, '$unreachable').map(sorted)).toEqual([['m'], ['m', 'n'], ['n']]);
  });

  it('[09 §8] a repeated call emits nothing', async () => {
    const { ctx, kit } = await booted();
    const atFirst = ctx.messaging.events.length;

    kit.setReachable([tail('m')], true);
    await setImmediate();
    expect(ctx.messaging.events.slice(atFirst)).toEqual([]);

    kit.setReachable([tail('m')], false);
    await setImmediate();
    const listed = ctx.messaging.events.length;
    kit.setReachable([tail('m')], false);
    await setImmediate();

    expect(ctx.messaging.events.slice(listed)).toEqual([]);
  });

  it('[09 §3.15] a bound device starts reachable, also when bound again after unbind', async () => {
    const { ctx, kit } = await booted();

    expect(await list(ctx)).toEqual([]);
    kit.setReachable([tail('m')], false);
    kit.unbindDevice(tail('m'));
    kit.bindDevice(tail('m'), meter, meterHandlers());

    expect(await list(ctx)).toEqual([]);
    expect(answer(await send(ctx, 'GET', 'm'))).toEqual({ body: { on: true } });
  });

  it('[09 §8] unbindDevice removes the tail and emits the list', async () => {
    const { ctx, kit } = await booted();
    kit.setReachable([tail('m'), tail('n')], false);
    await setImmediate();
    const before = ctx.messaging.events.length;

    kit.unbindDevice(tail('m'));
    await setImmediate();

    expect(await list(ctx)).toEqual(['n']);
    expect(emitted(ctx, '$unreachable', before)).toEqual([['n']]);
  });

  it('[09 §3.15] a tail that is no bound device is ignored', async () => {
    const { ctx, kit } = await booted();
    const before = ctx.messaging.events.length;

    kit.setReachable([tail('nothing'), tail('m.limit')], false);
    await setImmediate();

    expect(await list(ctx)).toEqual([]);
    expect(ctx.messaging.events.slice(before)).toEqual([]);
    expect(answer(await send(ctx, 'GET', 'm.limit'))).toEqual({ body: 9 });

    kit.setReachable([tail('nothing'), tail('m')], false);
    expect(await list(ctx)).toEqual(['m']);
  });
});

describe('a listed device', () => {
  it('[09 §8] a channel GET answers unreachable without calling onGet', async () => {
    const { ctx, kit, spies } = await booted();
    kit.setReachable([tail('m')], false);
    spies.get.mockClear();
    spies.getLimit.mockClear();

    expect(answer(await send(ctx, 'GET', 'm'))).toEqual(unreachable);
    expect(answer(await send(ctx, 'GET', 'm.limit'))).toEqual(unreachable);
    expect(spies.get).not.toHaveBeenCalled();
    expect(spies.getLimit).not.toHaveBeenCalled();
  });

  it('[09 §3.15] emit on a channel sends nothing', async () => {
    const { ctx, kit, device } = await booted();
    kit.setReachable([tail('m')], false);
    await setImmediate();
    const before = ctx.messaging.events.length;

    const { '@': root, limit } = device.fields;
    if (root === undefined || limit === undefined) throw new Error('a field is not bound');
    root.emit({ on: false });
    limit.emit(4);
    await setImmediate();

    expect(ctx.messaging.events.slice(before)).toEqual([]);
  });

  it('[09 §8] a reading still answers, and its emit is sent', async () => {
    const { ctx, kit, device } = await booted();
    kit.setReachable([tail('m')], false);
    await setImmediate();
    const before = ctx.messaging.events.length;

    const { level } = device.fields;
    if (level === undefined) throw new Error('a field is not bound');
    level.emit(8);

    expect(answer(await send(ctx, 'GET', 'm.level'))).toEqual({ body: 3 });
    expect(emitted(ctx, 'm.level', before)).toEqual([8]);
  });

  it('[09 §8] SET reaches the handler', async () => {
    const { ctx, kit, spies } = await booted();
    kit.setReachable([tail('m')], false);

    const res = await send(ctx, 'SET', 'm', { payload: { on: false } });

    expect(answer(res)).toEqual({ body: { on: false } });
    expect(spies.set).toHaveBeenCalledOnce();
  });

  it('[09 §3.15] CALL reaches the handler', async () => {
    const { ctx, kit, spies } = await booted();
    kit.setReachable([tail('m')], false);

    expect(answer(await send(ctx, 'CALL', 'm.reset'))).toEqual({ body: null });
    expect(spies.call).toHaveBeenCalledOnce();
  });

  it('[09 §3.15] GET returnFields naming a channel field is unreachable (09 §3.7)', async () => {
    const { ctx, kit } = bootDispatch();
    const onGet = vi.fn(() => false);
    kit.bindDevice(tail('bus'), bus, {
      input: { onGet: () => true },
      output: { onGet, onSet: (value: boolean) => value },
    });
    kit.attach();
    kit.setReachable([tail('bus')], false);
    const get = (returnFields: Value) => send(ctx, 'GET', 'bus', { options: { returnFields } });

    expect(answer(await get(['input', 'output']))).toEqual(unreachable);
    expect(answer(await get('*'))).toEqual(unreachable);
    expect(onGet).not.toHaveBeenCalled();
    expect(answer(await get(['input']))).toEqual({ body: { input: true } });
  });

  it('[09 §3.15] SET returnFields naming a channel sibling is timeout (09 §3.7)', async () => {
    const { ctx, kit, spies } = await booted();
    kit.setReachable([tail('m')], false);
    spies.getLimit.mockClear();

    const res = await send(ctx, 'SET', 'm', {
      payload: { on: false },
      options: { returnFields: ['limit'] },
    });

    expect(answer(res)).toEqual({ error: 'timeout' });
    expect(spies.set).toHaveBeenCalledOnce();
    expect(spies.getLimit).not.toHaveBeenCalled();
  });

  it('[09 §3.15] other devices are not affected', async () => {
    const { ctx, kit } = await booted();
    kit.setReachable([tail('m')], false);
    await setImmediate();
    const before = ctx.messaging.events.length;

    ctx.messaging.emit('n', { on: false });

    expect(answer(await send(ctx, 'GET', 'n'))).toEqual({ body: { on: true } });
    expect(answer(await send(ctx, 'GET', 'n.limit'))).toEqual({ body: 9 });
    expect(emitted(ctx, 'n', before)).toEqual([{ on: false }]);
  });

  it('[09 §8] reachable again: the current value of each subscribeable field is emitted', async () => {
    const { ctx, kit } = await booted();
    kit.setReachable([tail('m')], false);
    await setImmediate();
    const before = ctx.messaging.events.length;

    kit.setReachable([tail('m')], true);
    await setImmediate();

    expect(emitted(ctx, 'm', before)).toEqual([{ on: true }]);
    expect(emitted(ctx, 'm.level', before)).toEqual([3]);
    // `limit` and `total` are not subscribeable.
    expect(emitted(ctx, 'm.limit', before)).toEqual([]);
    expect(emitted(ctx, 'm.total', before)).toEqual([]);
    expect(answer(await send(ctx, 'GET', 'm'))).toEqual({ body: { on: true } });
  });
});
