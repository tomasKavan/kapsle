import { describe, expectTypeOf, it } from 'vitest';

import {
  channel,
  device,
  method,
  optional,
  reading,
  remoteDevice,
  Values,
  type Address,
  type CallOutcome,
  type Deadline,
  type InstanceContext,
} from './index.js';

const Counter = device('DI', {
  '@': reading(Values.bool()),
  since: channel(Values.timestamp(), { set: Values.uint64() }),
  total: optional(channel(Values.uint64())),
  reset: method('mutates', Values.timestamp(), Values.uint64(), { errorKinds: ['busy'] }),
});
const Bundle = device('BUNDLE', { a: reading(Values.bool()) });
const Trigger = device('TRIGGER', { '@': method('none', Values.void) });

// Typecheck only: nothing here runs.
declare const ctx: InstanceContext;
declare const at: Address;
const dev = remoteDevice(ctx, at, Counter);
const bundle = remoteDevice(ctx, at, Bundle);
const trigger = remoteDevice(ctx, at, Trigger);

describe('RemoteDevice: types', () => {
  it('[09 §8] get() compiles only when the device has "@"', () => {
    expectTypeOf<ReturnType<typeof dev.get>>().toEqualTypeOf<Promise<boolean>>();
    expectTypeOf(() => {
      // @ts-expect-error -- no '@' field
      bundle.get();
    }).toBeFunction();
  });

  it('[09 §3.11] get() does not compile when "@" is a method', () => {
    expectTypeOf(() => {
      // @ts-expect-error -- '@' is a method
      trigger.get();
    }).toBeFunction();
  });

  it('[09 §8] the getAll result has no key for a method field', () => {
    expectTypeOf<Awaited<ReturnType<typeof dev.getAll>>>().toEqualTypeOf<{
      readonly '@': boolean;
      readonly since: Date;
      readonly total: bigint;
    }>();
    expectTypeOf<Awaited<ReturnType<typeof dev.getAll>>>().not.toHaveProperty('reset');
  });

  it('[09 §3.11] a reading has no set; a method has no get', () => {
    expectTypeOf(dev.fields['@']).not.toHaveProperty('set');
    expectTypeOf(dev.fields.reset).not.toHaveProperty('get');
    expectTypeOf(dev.fields.reset).not.toHaveProperty('set');
    expectTypeOf(dev.fields.since).not.toHaveProperty('call');
  });

  it('[09 §3.11] getFields naming a method key does not compile', () => {
    expectTypeOf(() => dev.getFields(['@', 'total'])).returns.resolves.toEqualTypeOf<{
      readonly '@': boolean;
      readonly total: bigint;
    }>();
    // @ts-expect-error -- `reset` is a method
    expectTypeOf(() => dev.getFields(['reset'])).toBeFunction();
  });

  it('[09 §3.11] value, args and error-kind types follow the EndpointType', () => {
    expectTypeOf<ReturnType<typeof dev.fields.since.get>>().toEqualTypeOf<Promise<Date>>();
    expectTypeOf<Parameters<typeof dev.fields.since.set>[0]>().toEqualTypeOf<bigint>();
    expectTypeOf<ReturnType<typeof dev.fields.since.set>>().toEqualTypeOf<Promise<bigint>>();
    expectTypeOf<ReturnType<typeof dev.fields.total.get>>().toEqualTypeOf<Promise<bigint>>();
    expectTypeOf<Parameters<typeof dev.fields.reset.call>[0]>().toEqualTypeOf<bigint>();
    expectTypeOf<Parameters<typeof dev.fields.reset.call>[1]>().toEqualTypeOf<
      Deadline | undefined
    >();
    expectTypeOf<ReturnType<typeof dev.fields.reset.call>>().toEqualTypeOf<
      Promise<CallOutcome<Date, 'busy'>>
    >();
  });
});
