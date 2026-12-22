import { describe, expectTypeOf, it } from 'vitest';

import type { CoreKit, Plugin, PluginRegistry, Values, ValuesApi } from './index.js';

interface OwnerKit {
  readonly helper: () => string;
}

describe('factory and kit: types', () => {
  it('[04 §5.1a] a factory without an owner kit gets CoreKit', () => {
    type Kit = Parameters<Plugin<string>>[0];

    expectTypeOf<Kit>().toExtend<CoreKit>();
    expectTypeOf<CoreKit>().toExtend<Kit>();
  });

  it('[04 §5.1a] a factory gets CoreKit and the owner kit of its kind', () => {
    type Kit = Parameters<Plugin<string, OwnerKit>>[0];

    expectTypeOf<Kit>().toExtend<CoreKit & OwnerKit>();
    expectTypeOf<CoreKit & OwnerKit>().toExtend<Kit>();
    expectTypeOf<CoreKit>().not.toExtend<Kit>();
  });

  it('[04 §5.1a] a factory may be async', () => {
    expectTypeOf<ReturnType<Plugin<number>>>().toEqualTypeOf<number | Promise<number>>();
    expectTypeOf<(kit: CoreKit) => Promise<number>>().toExtend<Plugin<number>>();
    expectTypeOf<(kit: CoreKit) => Promise<string>>().not.toExtend<Plugin<number>>();
  });

  it('[04 §5.1a] CoreKit holds Values and the registry of the process', () => {
    expectTypeOf<keyof CoreKit>().toEqualTypeOf<'Values' | 'plugins'>();
    expectTypeOf<CoreKit['Values']>().toEqualTypeOf<ValuesApi>();
    expectTypeOf<CoreKit['plugins']>().toEqualTypeOf<PluginRegistry>();
  });

  it('[04 §5.1a] ValuesApi is the type of Values', () => {
    expectTypeOf<ValuesApi>().toEqualTypeOf<typeof Values>();
  });
});
