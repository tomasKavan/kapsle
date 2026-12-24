import { createKit, tail, type Request } from '@kapsle/module-sdk';
import { describe, expect, it, vi } from 'vitest';

import { RejectedPayload } from './rejected-payload.js';
import { boot, bus, cmd, di, ro } from './testing/bind-fixtures.js';
import { answer, send } from './testing/dispatch-fixtures.js';

const { device, reading, channel, method, Values } = createKit('device');

const done = () => Promise.resolve({ ok: true as const, result: true });

describe('attach() dispatching', () => {
  it('[09 §3.10] requests are not-ready before attach() and answered after it', async () => {
    const { ctx, kit } = boot();
    kit.bindDevice(tail('ro'), ro, { '@': { onGet: () => true, onSet: (v: boolean) => v } });
    kit.bindDevice(tail('cmd'), cmd, { '@': { onCall: done } });

    expect(answer(await send(ctx, 'GET', 'ro'))).toEqual({ error: 'not-ready' });
    kit.attach();

    expect(answer(await send(ctx, 'GET', 'ro'))).toEqual({ body: true });
    expect(answer(await send(ctx, 'SET', 'ro', { payload: false }))).toEqual({ body: false });
    expect(answer(await send(ctx, 'CALL', 'cmd'))).toEqual({ body: true });
  });

  it("[09 §3.6] GET answers the onGet value, encoded by the field's codec", async () => {
    const { ctx, plugins, kit } = boot();
    const clock = device('clock', {
      '@': reading(Values.struct({ at: Values.timestamp() })),
      last: reading(Values.timestamp()),
    });
    plugins.add('device', clock.kind, clock);
    kit.bindDevice(tail('c'), clock, {
      '@': { onGet: () => ({ at: new Date(5000) }) },
      last: { onGet: () => Promise.resolve(new Date(7000)) },
    });
    kit.attach();

    expect(answer(await send(ctx, 'GET', 'c'))).toEqual({ body: { at: 5 } });
    expect(answer(await send(ctx, 'GET', 'c.last'))).toEqual({ body: 7 });
  });

  it("[09 §3.1] SET passes the decoded value and answers the handler's TSet", async () => {
    const { ctx, plugins, kit } = boot();
    const counter = device('counter', {
      '@': channel(Values.timestamp(), { set: Values.uint64() }),
    });
    plugins.add('device', counter.kind, counter);
    const plain = vi.fn<(value: boolean) => Promise<boolean>>(() => Promise.resolve(false));
    const own = vi.fn((value: bigint) => value + 1n);
    kit.bindDevice(tail('ro'), ro, { '@': { onSet: plain } });
    kit.bindDevice(tail('n'), counter, { '@': { onSet: own } });
    kit.attach();

    expect(answer(await send(ctx, 'SET', 'ro', { payload: true }))).toEqual({ body: false });
    expect(plain.mock.calls[0]?.[0]).toBe(true);
    expect(answer(await send(ctx, 'SET', 'n', { payload: '12' }))).toEqual({ body: '13' });
    expect(own.mock.calls[0]?.[0]).toBe(12n);
  });

  it('[09 §3.6] CALL decodes the args and encodes the result', async () => {
    const { ctx, plugins, kit } = boot();
    const shift = device('shift', {
      '@': method('none', Values.timestamp(), Values.struct({ at: Values.timestamp() })),
    });
    plugins.add('device', shift.kind, shift);
    const onCall = vi.fn<(args: { at: Date }) => Promise<{ ok: true; result: Date }>>(() =>
      Promise.resolve({ ok: true, result: new Date(9000) }),
    );
    const bare = vi.fn(done);
    kit.bindDevice(tail('s'), shift, { '@': { onCall } });
    kit.bindDevice(tail('cmd'), cmd, { '@': { onCall: bare } });
    kit.attach();

    expect(answer(await send(ctx, 'CALL', 's', { payload: { at: 7 } }))).toEqual({ body: 9 });
    expect(onCall.mock.calls[0]?.[0]).toEqual({ at: new Date(7000) });
    expect(answer(await send(ctx, 'CALL', 'cmd'))).toEqual({ body: true });
    expect(bare).toHaveBeenCalledOnce();
  });

  it('[09 §3.6] handlers wired after bindDevice answer and get the Request', async () => {
    const { ctx, kit } = boot();
    const relay = kit.bindDevice(tail('ro'), ro, { '@': {} }).fields['@'];
    const call = kit.bindDevice(tail('cmd'), cmd, { '@': {} }).fields['@'];
    if (relay === undefined || call === undefined) throw new Error('a field is not bound');
    const requests: Request[] = [];
    kit.onGet(relay, (req) => {
      requests.push(req);
      return true;
    });
    kit.onSet(relay, (value: boolean, req) => {
      requests.push(req);
      return value;
    });
    kit.onCall(call, (_args: undefined, req) => {
      requests.push(req);
      return done();
    });
    kit.attach();

    expect(answer(await send(ctx, 'GET', 'ro'))).toEqual({ body: true });
    expect(answer(await send(ctx, 'SET', 'ro', { payload: false }))).toEqual({ body: false });
    expect(answer(await send(ctx, 'CALL', 'cmd'))).toEqual({ body: true });
    expect(requests.map((req) => [req.method, req.address])).toEqual([
      ['GET', 'ro'],
      ['SET', 'ro'],
      ['CALL', 'cmd'],
    ]);
    expect(requests[0]).toMatchObject({ origin: { instanceId: 'test' } });
  });

  it('[09 §3.6] a payload or args the codec refuses is bad-payload', async () => {
    const { ctx, plugins, kit } = boot();
    const typed = device('typed', {
      '@': method('mutates', Values.bool(), Values.struct({ n: Values.uint16() })),
    });
    plugins.add('device', typed.kind, typed);
    const onSet = vi.fn((value: boolean) => value);
    const onCall = vi.fn(done);
    kit.bindDevice(tail('ro'), ro, { '@': { onSet } });
    kit.bindDevice(tail('t'), typed, { '@': { onCall } });
    kit.attach();

    const bad = { error: 'bad-payload' };
    expect(answer(await send(ctx, 'SET', 'ro', { payload: 'on' }))).toEqual(bad);
    expect(answer(await send(ctx, 'CALL', 't', { payload: { n: 'one' } }))).toEqual(bad);
    expect(answer(await send(ctx, 'CALL', 't', { payload: {} }))).toEqual(bad);
    expect(onSet).not.toHaveBeenCalled();
    expect(onCall).not.toHaveBeenCalled();
  });

  it('[09 §3.1] a payload on a method without args is bad-payload', async () => {
    const { ctx, kit } = boot();
    const onCall = vi.fn(done);
    kit.bindDevice(tail('cmd'), cmd, { '@': { onCall } });
    kit.attach();

    const res = await send(ctx, 'CALL', 'cmd', { payload: true });

    expect(answer(res)).toEqual({ error: 'bad-payload' });
    expect(onCall).not.toHaveBeenCalled();
  });

  it('[05 §8] a tail that is not bound is unknown-address', async () => {
    const { ctx, kit } = boot();
    kit.bindDevice(tail('DI', '01'), di, { '@': {}, debounce: {} });
    kit.bindDevice(tail('ro'), ro, { '@': { onGet: () => true } });
    kit.attach();
    kit.unbindDevice(tail('ro'));

    const unknown = { error: 'unknown-address' };
    expect(answer(await send(ctx, 'GET', 'nothing'))).toEqual(unknown);
    expect(answer(await send(ctx, 'GET', 'DI.01.directSwitch'))).toEqual(unknown);
    expect(answer(await send(ctx, 'GET', 'ro'))).toEqual(unknown);
  });

  it("[05 §8] a method the field's shape lacks is unsupported-method", async () => {
    const { ctx, kit } = boot();
    kit.bindDevice(tail('bus'), bus, { input: {}, output: {} });
    kit.bindDevice(tail('cmd'), cmd, { '@': { onCall: done } });
    kit.attach();

    const unsupported = { error: 'unsupported-method' };
    expect(answer(await send(ctx, 'SET', 'bus.input', { payload: true }))).toEqual(unsupported);
    expect(answer(await send(ctx, 'CALL', 'bus.output'))).toEqual(unsupported);
    expect(answer(await send(ctx, 'GET', 'cmd'))).toEqual(unsupported);
    expect(answer(await send(ctx, 'SET', 'cmd', { payload: true }))).toEqual(unsupported);
  });

  it('[09 §3.5] a union channel takes a SET of its current mode only', async () => {
    const { ctx, plugins, kit } = boot();
    const value = Values.union('mode', {
      volts: Values.struct({ value: Values.uint16() }),
      amps: Values.struct({ value: Values.uint16() }),
    });
    const ao = device('ao', { '@': channel(value) });
    plugins.add('device', ao.kind, ao);
    kit.bindDevice(tail('ao'), ao, {
      '@': {
        onSet: (v) => {
          if (v.mode !== 'volts') throw new RejectedPayload('AO is in volts mode');
          return v;
        },
      },
    });
    kit.attach();

    const volts = { mode: 'volts', value: 3 };
    expect(answer(await send(ctx, 'SET', 'ao', { payload: volts }))).toEqual({ body: volts });
    expect(answer(await send(ctx, 'SET', 'ao', { payload: { mode: 'amps', value: 3 } }))).toEqual({
      error: 'bad-payload',
    });
  });

  it('[09 §8] access marks do not change an answer', async () => {
    const { ctx, plugins, kit } = boot();
    const marked = device('marked', {
      '@': channel(Values.struct({ on: Values.bool() }), {
        access: { read: 'administer', write: 'administer', inClients: 'forbidden' },
      }),
      act: method('mutates', Values.bool(), undefined, {
        access: { call: 'administer', proof: true },
      }),
    });
    plugins.add('device', marked.kind, marked);
    kit.bindDevice(tail('m'), marked, {
      '@': { onGet: () => ({ on: true }), onSet: (v) => v },
      act: { onCall: done },
    });
    kit.attach();

    expect(answer(await send(ctx, 'GET', 'm'))).toEqual({ body: { on: true } });
    expect(answer(await send(ctx, 'SET', 'm', { payload: { on: false } }))).toEqual({
      body: { on: false },
    });
    expect(answer(await send(ctx, 'CALL', 'm.act'))).toEqual({ body: true });
  });
});
