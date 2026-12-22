import { describe, expectTypeOf, it } from 'vitest';

import {
  channel,
  method,
  reading,
  Values,
  type ChannelType,
  type EndpointType,
  type MethodType,
  type Privilege,
  type ReadingType,
} from './index.js';

describe('endpoint types', () => {
  it('[09 §3.1] `effect` is on a method only', () => {
    expectTypeOf<ReadingType<boolean>>().not.toHaveProperty('effect');
    expectTypeOf<ChannelType<boolean>>().not.toHaveProperty('effect');
    expectTypeOf<MethodType<boolean>['effect']>().toEqualTypeOf<'none' | 'mutates'>();
  });

  it('[09 §3.2] Privilege is exactly view, operate, manage and administer', () => {
    expectTypeOf<Privilege>().toEqualTypeOf<'view' | 'operate' | 'manage' | 'administer'>();
  });

  it('[09 §3.2] each shape has only its own marks', () => {
    expectTypeOf<keyof NonNullable<ReadingType<boolean>['access']>>().toEqualTypeOf<
      'read' | 'inClients'
    >();
    expectTypeOf<keyof NonNullable<ChannelType<boolean>['access']>>().toEqualTypeOf<
      'read' | 'write' | 'proof' | 'inClients'
    >();
    expectTypeOf<keyof NonNullable<MethodType<boolean>['access']>>().toEqualTypeOf<
      'call' | 'proof' | 'inClients'
    >();
  });

  it('[09 §3.3] reading() and channel() infer their types from the arguments', () => {
    expectTypeOf(reading(Values.bool())).toEqualTypeOf<ReadingType<boolean>>();
    expectTypeOf(channel(Values.bool())).toEqualTypeOf<ChannelType<boolean, boolean>>();
    expectTypeOf(channel(Values.uint16(), { set: Values.string() })).toEqualTypeOf<
      ChannelType<number, string>
    >();
  });

  it('[09 §3.3] method() infers the result, the args and the error kinds', () => {
    expectTypeOf(method('none', Values.uint32())).toEqualTypeOf<MethodType<number>>();
    expectTypeOf(method('mutates', Values.bool(), Values.string())).toEqualTypeOf<
      MethodType<boolean, string>
    >();
    expectTypeOf(
      method('mutates', Values.bool(), Values.string(), { errorKinds: ['busy', 'jammed'] }),
    ).toEqualTypeOf<MethodType<boolean, string, 'busy' | 'jammed'>>();
  });

  it('[09 §3.1] EndpointType narrows on `shape`', () => {
    const narrow = (type: EndpointType<number>): void => {
      if (type.shape === 'reading') expectTypeOf(type).toEqualTypeOf<ReadingType<number>>();
      else if (type.shape === 'channel') {
        expectTypeOf(type).toEqualTypeOf<ChannelType<number, number>>();
      } else expectTypeOf(type).toEqualTypeOf<MethodType<number, number>>();
    };
    expectTypeOf(narrow).toBeFunction();
  });

  it('[09 §3.1] every builder result is an EndpointType', () => {
    type Any = EndpointType<unknown, unknown, string>;

    expectTypeOf(reading(Values.bool())).toExtend<Any>();
    expectTypeOf(channel(Values.bool())).toExtend<Any>();
    expectTypeOf(
      method('mutates', Values.void, Values.string(), { errorKinds: ['busy'] }),
    ).toExtend<Any>();
  });
});
