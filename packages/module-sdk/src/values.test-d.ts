import { describe, expectTypeOf, it } from 'vitest';

import {
  Values,
  type Actor,
  type Infer,
  type LocalizedText,
  type PluginRef,
  type Value,
  type ValueSchema,
  type ValueType,
} from './index.js';

const decoded = <T>(type: ValueType<T>): T => type.codec.decode(null);

describe('Values: types', () => {
  it('[06 §3] each factory infers its decoded type', () => {
    expectTypeOf(decoded(Values.bool())).toEqualTypeOf<boolean>();
    expectTypeOf(decoded(Values.string())).toEqualTypeOf<string>();
    expectTypeOf(decoded(Values.bytes())).toEqualTypeOf<Uint8Array>();
    expectTypeOf(decoded(Values.int8())).toEqualTypeOf<number>();
    expectTypeOf(decoded(Values.int16())).toEqualTypeOf<number>();
    expectTypeOf(decoded(Values.int32())).toEqualTypeOf<number>();
    expectTypeOf(decoded(Values.uint8())).toEqualTypeOf<number>();
    expectTypeOf(decoded(Values.uint16())).toEqualTypeOf<number>();
    expectTypeOf(decoded(Values.uint32())).toEqualTypeOf<number>();
    expectTypeOf(decoded(Values.float32())).toEqualTypeOf<number>();
    expectTypeOf(decoded(Values.float64())).toEqualTypeOf<number>();
    expectTypeOf(decoded(Values.tlv8())).toEqualTypeOf<Uint8Array>();
    expectTypeOf(decoded(Values.json())).toEqualTypeOf<unknown>();
    expectTypeOf<Infer<typeof Values.void>>().toBeVoid();
    expectTypeOf(decoded(Values.text())).toEqualTypeOf<LocalizedText>();
    expectTypeOf(decoded(Values.schema())).toEqualTypeOf<ValueSchema>();
  });

  it('[06 §2] int64 and uint64 are bigint, timestamp is Date', () => {
    expectTypeOf(decoded(Values.int64())).toEqualTypeOf<bigint>();
    expectTypeOf(decoded(Values.uint64())).toEqualTypeOf<bigint>();
    expectTypeOf(decoded(Values.timestamp())).toEqualTypeOf<Date>();
  });

  it('[06 §3] combinators infer from their parts', () => {
    const struct = decoded(
      Values.struct({
        a: Values.string(),
        note: Values.optional(Values.int64()),
        by: Values.actor(),
      }),
    );

    expectTypeOf(struct).toEqualTypeOf<{
      readonly a: string;
      readonly note: bigint | undefined;
      readonly by: Actor | undefined;
    }>();
    expectTypeOf(decoded(Values.optional(Values.bool()))).toEqualTypeOf<boolean | undefined>();
    expectTypeOf(decoded(Values.array(Values.int64()))).toEqualTypeOf<readonly bigint[]>();
    expectTypeOf(decoded(Values.record(Values.int64()))).toEqualTypeOf<
      Readonly<Record<string, bigint>>
    >();
    expectTypeOf(decoded(Values.actor())).toEqualTypeOf<Actor | undefined>();
  });

  it('[06 §3] plugin is a `PluginRef` with a `Value` config, also inside a struct', () => {
    expectTypeOf(Values.plugin('dali-controller')).toEqualTypeOf<ValueType<PluginRef>>();
    expectTypeOf(decoded(Values.plugin('dali-controller')).config).toEqualTypeOf<Value>();
    expectTypeOf(decoded(Values.struct({ ctrl: Values.plugin('dali-controller') }))).toEqualTypeOf<{
      readonly ctrl: PluginRef;
    }>();
  });

  it('[06 §3] union carries the discriminant', () => {
    const value = decoded(
      Values.union('mode', {
        count: Values.struct({ n: Values.int64() }),
        off: Values.struct({}),
      }),
    );

    expectTypeOf(value.mode).toEqualTypeOf<'count' | 'off'>();
    if (value.mode === 'count') expectTypeOf(value.n).toEqualTypeOf<bigint>();
  });
});
