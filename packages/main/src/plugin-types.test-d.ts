/**
 * What a plugin author takes from `kapsle` by `import type` (basics/01 §3.1, 04 §5.1a). The plugins
 * below use nothing of the host but these types and their kit. `kapsle` does not resolve inside the
 * workspace, so its entrypoint stands for it; the installed package is `pkg01`.
 */
import type * as driverKitPackage from '@kapsle/driver-kit';
import type * as hwDefinitions from '@kapsle/hw-definitions';
import type * as lineKit from '@kapsle/line-kit';
import type * as modbusKit from '@kapsle/modbus-kit';
import type * as moduleSdk from '@kapsle/module-sdk';
import type * as wsKit from '@kapsle/ws-kit';
import { describe, expectTypeOf, it } from 'vitest';

import type {
  Address,
  ApiId,
  ApiPlugin,
  ApiPluginKit,
  CalendarClock,
  CallOutcome,
  Clock,
  Configurable,
  CoreKit,
  Deadline,
  DeviceKit,
  DevicePlugin,
  DriverId,
  DriverKit,
  DriverKitLib,
  DriverPlugin,
  DriverPluginKit,
  HostKits,
  HwDefinitionPlugin,
  HwModbusKit,
  Infer,
  InstanceContext,
  Issue,
  KindDefinition,
  LineTransport,
  LocalizedText,
  Logger,
  MessagingHandle,
  ModbusHandshake,
  ModbusKindBinder,
  ModbusLib,
  ModbusTransport,
  ModuleDescriptor,
  ModuleInstance,
  NestedPlugin,
  Plugin,
  PluginMeta,
  PluginRegistry,
  ReadingType,
  Tail,
  Value,
  ValuesApi,
  ValueSchema,
  ValueType,
  WsExtension,
  WsExtensionDescriptor,
  WsExtensionPlugin,
  WsKit,
} from './index.js';

interface ExampleConfig {
  scanMs: number;
}

type DriverFactoryKit = Parameters<DriverPlugin<ExampleConfig>>[0];
type ApiFactoryKit = Parameters<ApiPlugin<ExampleConfig>>[0];

/** The instance of the example plugins. */
declare function instanceOf(ctx: InstanceContext, lib?: unknown): ModuleInstance<ExampleConfig>;

describe('the types `kapsle` exports are those of their owners', () => {
  it('[basics/01 §3.1] the module contract of module-sdk', () => {
    expectTypeOf<ModuleDescriptor<ExampleConfig>>().toEqualTypeOf<
      moduleSdk.ModuleDescriptor<ExampleConfig>
    >();
    expectTypeOf<ModuleInstance<ExampleConfig>>().toEqualTypeOf<
      moduleSdk.ModuleInstance<ExampleConfig>
    >();
    expectTypeOf<InstanceContext>().toEqualTypeOf<moduleSdk.InstanceContext>();
  });

  it('[basics/01 §3.1] the plugin contract of module-sdk', () => {
    type Fields = { '@': ReadingType<boolean> };

    expectTypeOf<Plugin<string, { alpha: number }>>().toEqualTypeOf<
      moduleSdk.Plugin<string, { alpha: number }>
    >();
    expectTypeOf<CoreKit>().toEqualTypeOf<moduleSdk.CoreKit>();
    expectTypeOf<KindDefinition<string, { alpha: number }>>().toEqualTypeOf<
      moduleSdk.KindDefinition<string, { alpha: number }>
    >();
    expectTypeOf<PluginMeta>().toEqualTypeOf<moduleSdk.PluginMeta>();
    expectTypeOf<Configurable<ExampleConfig>>().toEqualTypeOf<
      moduleSdk.Configurable<ExampleConfig>
    >();
    expectTypeOf<NestedPlugin>().toEqualTypeOf<moduleSdk.NestedPlugin>();
    expectTypeOf<PluginRegistry>().toEqualTypeOf<moduleSdk.PluginRegistry>();
    expectTypeOf<HostKits>().toEqualTypeOf<moduleSdk.HostKits>();
    expectTypeOf<DevicePlugin<Fields>>().toEqualTypeOf<moduleSdk.DevicePlugin<Fields>>();
    expectTypeOf<DeviceKit>().toEqualTypeOf<moduleSdk.DeviceKit>();
  });

  it('[basics/01 §3.1] messaging and the common services of module-sdk', () => {
    expectTypeOf<MessagingHandle>().toEqualTypeOf<moduleSdk.MessagingHandle>();
    expectTypeOf<CallOutcome<number, 'busy'>>().toEqualTypeOf<
      moduleSdk.CallOutcome<number, 'busy'>
    >();
    expectTypeOf<DriverId>().toEqualTypeOf<moduleSdk.DriverId>();
    expectTypeOf<ApiId>().toEqualTypeOf<moduleSdk.ApiId>();
    expectTypeOf<Tail>().toEqualTypeOf<moduleSdk.Tail>();
    expectTypeOf<Address>().toEqualTypeOf<moduleSdk.Address>();
    expectTypeOf<Logger>().toEqualTypeOf<moduleSdk.Logger>();
    expectTypeOf<Clock>().toEqualTypeOf<moduleSdk.Clock>();
    expectTypeOf<CalendarClock>().toEqualTypeOf<moduleSdk.CalendarClock>();
    expectTypeOf<Deadline>().toEqualTypeOf<moduleSdk.Deadline>();
  });

  it('[basics/01 §3.1] values and schemas of module-sdk', () => {
    expectTypeOf<ValueType<bigint>>().toEqualTypeOf<moduleSdk.ValueType<bigint>>();
    expectTypeOf<Infer<ValueType<bigint>>>().toEqualTypeOf<bigint>();
    expectTypeOf<ValuesApi>().toEqualTypeOf<moduleSdk.ValuesApi>();
    expectTypeOf<Value>().toEqualTypeOf<moduleSdk.Value>();
    expectTypeOf<ValueSchema>().toEqualTypeOf<moduleSdk.ValueSchema>();
    expectTypeOf<Issue>().toEqualTypeOf<moduleSdk.Issue>();
    expectTypeOf<LocalizedText>().toEqualTypeOf<moduleSdk.LocalizedText>();
  });

  it('[basics/01 §3.1] driver-kit, modbus-kit, line-kit and ws-kit', () => {
    expectTypeOf<DriverKit>().toEqualTypeOf<driverKitPackage.DriverKit>();
    expectTypeOf<DriverKitLib>().toEqualTypeOf<driverKitPackage.DriverKitLib>();
    expectTypeOf<ModbusLib>().toEqualTypeOf<modbusKit.ModbusLib>();
    expectTypeOf<ModbusTransport>().toEqualTypeOf<modbusKit.ModbusTransport>();
    expectTypeOf<HwModbusKit>().toEqualTypeOf<modbusKit.HwModbusKit>();
    expectTypeOf<ModbusKindBinder>().toEqualTypeOf<modbusKit.ModbusKindBinder>();
    expectTypeOf<ModbusHandshake>().toEqualTypeOf<modbusKit.ModbusHandshake>();
    expectTypeOf<LineTransport>().toEqualTypeOf<lineKit.LineTransport>();
    expectTypeOf<WsKit>().toEqualTypeOf<wsKit.WsKit>();
    expectTypeOf<WsExtensionPlugin<ExampleConfig>>().toEqualTypeOf<
      wsKit.WsExtensionPlugin<ExampleConfig>
    >();
    expectTypeOf<WsExtensionDescriptor<ExampleConfig>>().toEqualTypeOf<
      wsKit.WsExtensionDescriptor<ExampleConfig>
    >();
    expectTypeOf<WsExtension>().toEqualTypeOf<wsKit.WsExtension>();
  });

  it('[04 §5.1] an `hw-definition` plugin names its file', () => {
    const wm3f: HwDefinitionPlugin = () => ({
      meta: { label: { en: 'WM-3F' } },
      file: './defs/wm-3f.yaml',
    });
    // @ts-expect-error -- without `file`
    const noFile: HwDefinitionPlugin = () => ({ meta: { label: { en: 'WM-3F' } } });

    expectTypeOf(wm3f).toEqualTypeOf<hwDefinitions.HwDefinitionPlugin>();
    expectTypeOf(noFile).toEqualTypeOf<hwDefinitions.HwDefinitionPlugin>();
  });
});

describe('DriverPlugin and ApiPlugin', () => {
  it('[04 §5.1a] DriverPlugin<C> is Plugin<ModuleDescriptor<C>, DriverPluginKit>', () => {
    expectTypeOf<DriverPlugin<ExampleConfig>>().toEqualTypeOf<
      Plugin<ModuleDescriptor<ExampleConfig>, DriverPluginKit>
    >();
  });

  it('[04 §5.1a] the driver kit is CoreKit with driverKit, modbus and line', () => {
    expectTypeOf<keyof DriverFactoryKit>().toEqualTypeOf<
      'Values' | 'plugins' | 'driverKit' | 'modbus' | 'line'
    >();
    expectTypeOf<DriverFactoryKit>().toExtend<CoreKit>();
    expectTypeOf<DriverFactoryKit['driverKit']>().toEqualTypeOf<DriverKitLib>();
    expectTypeOf<DriverFactoryKit['modbus']>().toEqualTypeOf<ModbusLib>();
    expectTypeOf<DriverFactoryKit['line']['createLineTransport']>().toEqualTypeOf<
      typeof lineKit.createLineTransport
    >();
  });

  it('[04 §5.1a] ApiPlugin<C> is Plugin<ModuleDescriptor<C>, ApiPluginKit>', () => {
    expectTypeOf<ApiPlugin<ExampleConfig>>().toEqualTypeOf<
      Plugin<ModuleDescriptor<ExampleConfig>, ApiPluginKit>
    >();
  });

  it('[04 §5.1a] the api kit is CoreKit with ws', () => {
    expectTypeOf<keyof ApiFactoryKit>().toEqualTypeOf<'Values' | 'plugins' | 'ws'>();
    expectTypeOf<ApiFactoryKit>().toExtend<CoreKit>();
    expectTypeOf<ApiFactoryKit['ws']>().toEqualTypeOf<WsKit['ws']>();
  });
});

describe('a plugin typed only by `import type`', () => {
  it('[02 §6] a driver plugin compiles', () => {
    const example: DriverPlugin<ExampleConfig> = ({ Values, driverKit }) => ({
      meta: { label: { en: 'Example' } },
      config: Values.struct({
        scanMs: Values.uint32({ label: 'Scan period', unit: 'ms', min: 10, default: 100 }),
      }),
      isConfigEqual: (a, b) => {
        expectTypeOf(a).toEqualTypeOf<ExampleConfig>();
        return a.scanMs === b.scanMs;
      },
      createInstance: (ctx) => {
        expectTypeOf(ctx).toEqualTypeOf<InstanceContext>();
        const kit = driverKit.create(ctx);
        expectTypeOf(kit).toEqualTypeOf<DriverKit>();
        return instanceOf(ctx, kit);
      },
    });

    expectTypeOf(example).toEqualTypeOf<DriverPlugin<ExampleConfig>>();
  });

  it('[04 §5.1a] an api plugin compiles', () => {
    const example: ApiPlugin<ExampleConfig> = ({ Values, ws }) => ({
      meta: { label: { en: 'Example' } },
      config: Values.struct({ scanMs: Values.uint32() }),
      isConfigEqual: (a, b) => a.scanMs === b.scanMs,
      createInstance: (ctx) => {
        expectTypeOf(ws.refusal(4401, 'no auth')).toEqualTypeOf<wsKit.WsRefusal>();
        return instanceOf(ctx, ws);
      },
    });

    expectTypeOf(example).toEqualTypeOf<ApiPlugin<ExampleConfig>>();
  });

  it('[04 §5.1a] a device plugin compiles with `satisfies DevicePlugin<any>`', () => {
    const wmRelay = (({ device, reading, channel, Values }) =>
      device('acme.wm-relay', {
        '@': channel(Values.bool()),
        energy: reading(Values.struct({ kWh: Values.float32({ unit: 'kWh' }) })),
        // eslint-disable-next-line @typescript-eslint/no-explicit-any -- as 04 §5.1a writes it
      })) satisfies DevicePlugin<any>;
    type WmRelay = Awaited<ReturnType<typeof wmRelay>>;

    expectTypeOf(wmRelay).parameter(0).toEqualTypeOf<CoreKit & DeviceKit>();
    // the fields survive `satisfies`: consumers take this type
    expectTypeOf<keyof WmRelay['fields']>().toEqualTypeOf<'@' | 'energy'>();
  });

  it('[04 §5.1a] a wrong descriptor does not compile', () => {
    // @ts-expect-error -- without `isConfigEqual`
    const driver: DriverPlugin<ExampleConfig> = ({ Values }) => ({
      meta: { label: { en: 'Example' } },
      config: Values.struct({ scanMs: Values.uint32() }),
      createInstance: (ctx: InstanceContext) => instanceOf(ctx),
    });
    const api: ApiPlugin<ExampleConfig> = ({ Values }) => ({
      meta: { label: { en: 'Example' } },
      // @ts-expect-error -- not the config of ExampleConfig
      config: Values.struct({ port: Values.uint16() }),
      isConfigEqual: () => true,
      createInstance: (ctx: InstanceContext) => instanceOf(ctx),
    });

    expectTypeOf(driver).toEqualTypeOf<DriverPlugin<ExampleConfig>>();
    expectTypeOf(api).toEqualTypeOf<ApiPlugin<ExampleConfig>>();
  });

  it('[04 §5.1a] a namespace of another kind is not in the kit', () => {
    // @ts-expect-error -- `ws` is of the kinds `api` and `ws-extension`
    expectTypeOf<DriverFactoryKit['ws']>();
    // @ts-expect-error -- `device` is of the kind `device`
    expectTypeOf<DriverFactoryKit['device']>();
    // @ts-expect-error -- `driverKit` is of the kind `driver`
    expectTypeOf<ApiFactoryKit['driverKit']>();
  });
});
