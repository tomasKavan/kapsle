import { describe, expectTypeOf, it } from 'vitest';

import {
  channel,
  device,
  method,
  optional,
  reading,
  Values,
  type ChannelType,
  type MethodType,
  type OptionalEndpointType,
  type ReadingType,
} from './index.js';

describe('device(): types', () => {
  it('[09 §3.4] DeviceType keeps the type of each field, optional ones told apart', () => {
    const type = device('DI', {
      '@': reading(Values.bool()),
      debounce: channel(Values.uint16()),
      directSwitch: optional(channel(Values.bool())),
      reset: method('mutates', Values.void),
    });

    expectTypeOf(type.fields['@']).toEqualTypeOf<ReadingType<boolean>>();
    expectTypeOf(type.fields.debounce).toEqualTypeOf<ChannelType<number, number>>();
    expectTypeOf(type.fields.directSwitch).toEqualTypeOf<
      OptionalEndpointType<ChannelType<boolean, boolean>>
    >();
    expectTypeOf(type.fields.reset).toEqualTypeOf<MethodType<void>>();
    expectTypeOf(type.fields).not.toHaveProperty('other');
  });
});
