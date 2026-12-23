import { describe, expectTypeOf, it } from 'vitest';

import {
  createKit,
  type CoreKit,
  type DeviceKit,
  type DevicePlugin,
  type DeviceType,
  type KindDefinition,
  type Plugin,
  type ReadingType,
} from './index.js';

declare const definition: KindDefinition<unknown, { alpha: number }>;

describe('[04] createKit: types', () => {
  it('[04 §5.1a] `device` is typed with the builders', () => {
    expectTypeOf(createKit('device')).toEqualTypeOf<CoreKit & DeviceKit>();
  });

  it('[04 §5.1a] a given `definition` types its kit', () => {
    expectTypeOf(createKit('acme.a', { definition })).toEqualTypeOf<CoreKit & { alpha: number }>();
  });

  it('[04 §5.1a] `DevicePlugin<F>` is `Plugin<DeviceType<F>, DeviceKit>`', () => {
    type F = { '@': ReadingType<boolean> };

    expectTypeOf<DevicePlugin<F>>().toEqualTypeOf<Plugin<DeviceType<F>, DeviceKit>>();
  });
});
