import type { Issue } from '@kapsle/client';
import { describe, expectTypeOf, it } from 'vitest';

import {
  isModuleDescriptor,
  Values,
  type Configurable,
  type DriverId,
  type Infer,
  type InstanceContext,
  type ModuleDescriptor,
  type ModuleInstance,
  type NestedPlugin,
  type Plugin,
  type PluginMeta,
  type ValuesApi,
  type ValueType,
} from './index.js';

function exampleConfig(values: ValuesApi) {
  return values.struct({
    transport: values.struct({
      host: values.string({ label: 'Host' }),
      port: values.uint16({ label: 'Port', min: 1, default: 502 }),
    }),
    scanMs: values.uint32({ label: 'Scan period', unit: 'ms', min: 10, default: 100 }),
  });
}
type ExampleConfig = Infer<ReturnType<typeof exampleConfig>>;

describe('module contract: types', () => {
  it('[02 §6] the example module types its config and its instance', () => {
    const example: Plugin<ModuleDescriptor<ExampleConfig>> = ({ Values }) => ({
      meta: { label: { en: 'Example' } },
      config: exampleConfig(Values),
      isConfigEqual: (a, b) => {
        expectTypeOf(a).toEqualTypeOf<ExampleConfig>();
        expectTypeOf(b).toEqualTypeOf<ExampleConfig>();
        return a.scanMs === b.scanMs;
      },
      createInstance: (ctx) => {
        expectTypeOf(ctx).toEqualTypeOf<InstanceContext>();
        return {
          configure: (config) => {
            expectTypeOf(config).toEqualTypeOf<ExampleConfig>();
            return Promise.resolve();
          },
          start: () => Promise.resolve(),
          drain: () => Promise.resolve(),
          stop: () => Promise.resolve(),
        };
      },
    });

    expectTypeOf(example).returns.toExtend<
      ModuleDescriptor<ExampleConfig> | Promise<ModuleDescriptor<ExampleConfig>>
    >();
    type Descriptor = Awaited<ReturnType<typeof example>>;
    expectTypeOf<ReturnType<Descriptor['createInstance']>>().toEqualTypeOf<
      ModuleInstance<ExampleConfig>
    >();
    expectTypeOf<Descriptor>().toExtend<Configurable<ExampleConfig>>();
    expectTypeOf<ExampleConfig['scanMs']>().toEqualTypeOf<number>();
  });

  it('[02 §6] isModuleDescriptor narrows unknown', () => {
    const x: unknown = Values;
    if (isModuleDescriptor(x)) {
      expectTypeOf(x).toEqualTypeOf<ModuleDescriptor<unknown>>();
    }
    expectTypeOf(isModuleDescriptor).guards.toEqualTypeOf<ModuleDescriptor<unknown>>();
  });

  it('[02 §6] an instance needs configure, start, drain and stop', () => {
    type Instance = ModuleInstance<ExampleConfig>;
    type Required = Pick<Instance, 'configure' | 'start' | 'drain' | 'stop'>;

    expectTypeOf<Required>().toExtend<Instance>();
    expectTypeOf<Omit<Required, 'configure'>>().not.toExtend<Instance>();
    expectTypeOf<Omit<Required, 'start'>>().not.toExtend<Instance>();
    expectTypeOf<Omit<Required, 'drain'>>().not.toExtend<Instance>();
    expectTypeOf<Omit<Required, 'stop'>>().not.toExtend<Instance>();
  });

  it('[02 §6] reload and prepareReload are optional and take the config', () => {
    type Instance = ModuleInstance<ExampleConfig>;

    expectTypeOf<Instance['reload']>().toEqualTypeOf<
      ((config: ExampleConfig) => Promise<void>) | undefined
    >();
    expectTypeOf<Instance['prepareReload']>().toEqualTypeOf<
      ((nextConfig: ExampleConfig) => Promise<void>) | undefined
    >();
  });

  it('[04 §5.1] Configurable needs meta and config; rules and declaredLinks are optional', () => {
    type Subject = Configurable<ExampleConfig>;
    interface Required {
      readonly meta: PluginMeta;
      readonly config: ValueType<ExampleConfig>;
    }

    expectTypeOf<Required>().toExtend<Subject>();
    expectTypeOf<Omit<Required, 'meta'>>().not.toExtend<Subject>();
    expectTypeOf<Omit<Required, 'config'>>().not.toExtend<Subject>();
    expectTypeOf<Subject['rules']>().toEqualTypeOf<
      ((config: ExampleConfig, nested: readonly NestedPlugin[]) => readonly Issue[]) | undefined
    >();
    expectTypeOf<Subject['declaredLinks']>().toEqualTypeOf<
      ((config: ExampleConfig) => { readonly drivers: readonly DriverId[] }) | undefined
    >();
  });

  it('[04 §5.1] `rules` may take only the config', () => {
    interface OneArgument {
      readonly meta: PluginMeta;
      readonly config: ValueType<ExampleConfig>;
      readonly rules: (config: ExampleConfig) => readonly Issue[];
    }

    expectTypeOf<OneArgument>().toExtend<Configurable<ExampleConfig>>();
  });

  it('[04 §5.1] NestedPlugin is the path of the ref, its `use` and the plugin', () => {
    expectTypeOf<NestedPlugin>().toEqualTypeOf<{
      readonly path: Issue['path'];
      readonly use: string;
      readonly plugin: Configurable<unknown>;
    }>();
  });

  it('[04 §5.1] declaredResources is optional and names strings', () => {
    expectTypeOf<Configurable<ExampleConfig>['declaredResources']>().toEqualTypeOf<
      ((config: ExampleConfig) => readonly string[]) | undefined
    >();
  });
});
