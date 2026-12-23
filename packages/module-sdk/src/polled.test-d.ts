import { describe, expectTypeOf, it } from 'vitest';

import { device, polled, Values, type DeviceType, type ReadingType } from './index.js';

const type = polled({ value: Values.bool(), counter: Values.uint32() });
type Decoded = ReturnType<typeof type.codec.decode>;

describe('[09] polled: types', () => {
  it('[09 §3.3] infers each field’s type and `polled`', () => {
    expectTypeOf<keyof Decoded>().toEqualTypeOf<'value' | 'counter' | 'polled'>();
    expectTypeOf<Decoded['value']>().toEqualTypeOf<boolean>();
    expectTypeOf<Decoded['counter']>().toEqualTypeOf<number>();
    expectTypeOf<Decoded['polled']>().toEqualTypeOf<{ readAt: Date; stale: boolean }>();
  });

  it('[09 §3.3] fits a `device()` field', () => {
    const relay = device('acme.relay', { '@': type });

    expectTypeOf(relay).toExtend<DeviceType<{ '@': ReadingType<Decoded> }>>();
  });
});
