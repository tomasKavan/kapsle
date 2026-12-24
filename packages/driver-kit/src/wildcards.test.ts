import { address, driverId, millis, tail, type Event } from '@kapsle/module-sdk';
import { fakeContext, type FakeContext } from '@kapsle/module-sdk/testing';
import { describe, expect, it } from 'vitest';

import type { DriverKit } from './driver-kit.js';
import { SourceUnreachable } from './source-unreachable.js';
import { bootDispatch, meter, meterHandlers } from './testing/dispatch-fixtures.js';

/** A `meter`; `level` is its one subscribeable sibling. */
const bind = (kit: DriverKit, at: string) => kit.bindDevice(tail(at), meter, meterHandlers());

const expand = (ctx: FakeContext, pattern: string) =>
  [...ctx.messaging.expand(tail(pattern))].sort();

/** The events of endpoints; reserved tails such as `$introspect` are not looked at here. */
const endpointEvents = (ctx: FakeContext) =>
  ctx.messaging.events.filter((event) => !event.address.includes(':$'));

const emitted = (ctx: FakeContext) =>
  endpointEvents(ctx)
    .map((event) => event.address)
    .sort();

/** Another instance subscribed to `pattern` of the driver on `ctx`; returns what it receives. */
function subscriber(ctx: FakeContext, pattern: string): Event[] {
  const other = fakeContext();
  const received: Event[] = [];
  other.messaging.peer(driverId('self'), {
    onRequest: (req) => ctx.messaging.request(req),
    onEmit: ctx.messaging.onEmit,
    expand: ctx.messaging.expand,
  });
  other.messaging.subscribe(address(driverId('self'), tail(pattern)), (event) => {
    received.push(event);
  });
  return received;
}

/** Lets pending deliveries run; no time passes. */
const settle = (ctx: FakeContext) => ctx.clock.advance(millis(0));

const got = (events: readonly Event[]) =>
  events.map((event) => [event.address, event.value]).sort();

const bothDevices = [
  ['self:DI.01', { on: true }],
  ['self:DI.01.level', 3],
  ['self:DI.02', { on: true }],
  ['self:DI.02.level', 3],
];

describe('wildcards, emit and unbind', () => {
  it('[09 §8] DI.* lists every covered subscribeable tail, siblings included', () => {
    const { ctx, kit } = bootDispatch();
    bind(kit, 'DI.01');
    bind(kit, 'DI.02');
    bind(kit, 'RO.01');
    kit.attach();

    expect(expand(ctx, 'DI.*')).toEqual(['DI.01', 'DI.01.level', 'DI.02', 'DI.02.level']);
  });

  it('[09 §7] a device tail lists its subscribeable fields only', () => {
    const { ctx, kit } = bootDispatch();
    bind(kit, 'DI.01');
    kit.attach();

    expect(expand(ctx, 'DI.01')).toEqual(['DI.01', 'DI.01.level']);
  });

  it('[09 §8] a literal that covers nothing answers itself', () => {
    const { ctx, kit } = bootDispatch();
    bind(kit, 'DI.01');
    kit.attach();

    expect(expand(ctx, 'DI.09')).toEqual(['DI.09']);
  });

  it("[09 §3.6] emit sends the encoded value on the field's own tail", () => {
    const { ctx, kit } = bootDispatch();
    const device = bind(kit, 'm');
    kit.attach();

    device.fields.total?.emit(new Date(8000));
    device.fields['@']?.emit({ on: false });

    expect(endpointEvents(ctx).map((event) => [event.address, event.value])).toEqual([
      ['self:m.total', 8],
      ['self:m', { on: false }],
    ]);
  });

  it('[09 §8] a device bound after subscribing emits values that reach the subscriber', async () => {
    const { ctx, kit } = bootDispatch();
    kit.attach();
    const received = subscriber(ctx, 'DI.*');
    await settle(ctx);

    bind(kit, 'DI.01');
    bind(kit, 'DI.02');
    await settle(ctx);

    expect(got(received)).toEqual(bothDevices);
  });

  it('[09 §7] bind after attach() emits nothing without onGet or subscribe', async () => {
    const { ctx, kit } = bootDispatch();
    kit.attach();

    kit.bindDevice(tail('DI', '01'), meter, { ...meterHandlers(), level: {} });
    await settle(ctx);

    expect(emitted(ctx)).toEqual(['self:DI.01']);
  });

  it.each([
    ['an error', new Error('boom')],
    ['SourceUnreachable', new SourceUnreachable('bus down')],
  ])('[09 §7] bind after attach() emits nothing for an onGet throwing %s', async (_, error) => {
    const { ctx, kit } = bootDispatch();
    kit.attach();
    const level = {
      onGet: (): never => {
        throw error;
      },
    };

    kit.bindDevice(tail('DI', '01'), meter, { ...meterHandlers(), level });
    await settle(ctx);

    expect(emitted(ctx)).toEqual(['self:DI.01']);
  });

  it('[05 §4] an onGet that throws on a late bind is logged', async () => {
    const { ctx, kit } = bootDispatch();
    kit.attach();
    const level = {
      onGet: (): never => {
        throw new Error('boom');
      },
    };

    kit.bindDevice(tail('DI', '01'), meter, { ...meterHandlers(), level });
    await settle(ctx);

    expect(ctx.log.entries.map((entry) => entry.level)).toContain('error');
  });

  it('[09 §7] a value emitted while a late bind reads is not followed by the older one', async () => {
    const { ctx, kit } = bootDispatch();
    kit.attach();
    let read: ((value: number) => void) | undefined;
    const onGet = () =>
      new Promise<number>((resolve) => {
        read = resolve;
      });

    const device = kit.bindDevice(tail('m'), meter, { ...meterHandlers(), level: { onGet } });
    await settle(ctx);
    device.fields.level?.emit(8);
    if (read === undefined) throw new Error('onGet was not called');
    read(3);
    await settle(ctx);

    const levels = endpointEvents(ctx).filter((event) => event.address === 'self:m.level');
    expect(levels.map((event) => event.value)).toEqual([8]);
  });

  it("[09 §8] DI.* events carry each field's concrete tail", async () => {
    const { ctx, kit } = bootDispatch();
    bind(kit, 'DI.01');
    const second = bind(kit, 'DI.02');
    kit.attach();
    const received = subscriber(ctx, 'DI.*');
    await settle(ctx);

    expect(got(received)).toEqual(bothDevices);

    received.length = 0;
    second.fields.level?.emit(4);
    await settle(ctx);

    expect(got(received)).toEqual([['self:DI.02.level', 4]]);
  });

  it('[09 §8] an unbound device is not listed and its old handles emit nothing', () => {
    const { ctx, kit } = bootDispatch();
    const gone = bind(kit, 'DI.01');
    bind(kit, 'DI.02');
    kit.attach();

    kit.unbindDevice(tail('DI', '01'));
    gone.fields['@']?.emit({ on: false });
    gone.fields.level?.emit(1);

    expect(expand(ctx, 'DI.*')).toEqual(['DI.02', 'DI.02.level']);
    expect(emitted(ctx)).toEqual([]);
  });
});
